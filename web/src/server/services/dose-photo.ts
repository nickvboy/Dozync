import "server-only";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@/server/db";

export const MAX_DOSE_PHOTO_BYTES = 128 * 1024;

// Only accept small JPEGs. Drop APP/COM segments (including EXIF/GPS) before storage.
export function sanitizeDoseJpeg(input: Uint8Array): Buffer | null {
  const b = Buffer.from(input);
  if (b.length < 12 || b.length > MAX_DOSE_PHOTO_BYTES ||
      b[0] !== 0xff || b[1] !== 0xd8 ||
      b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return null;
  const parts: Buffer[] = [b.subarray(0, 2)];
  let pos = 2, dimensions = false;
  while (pos < b.length - 2) {
    const start = pos;
    if (b[pos++] !== 0xff) return null;
    while (pos < b.length && b[pos] === 0xff) pos++;
    const marker = b[pos++];
    if (marker == null || marker === 0x00 || marker === 0xd8 || marker === 0xd9 ||
        marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || pos + 2 > b.length) return null;
    const length = b.readUInt16BE(pos);
    if (length < 2 || pos + length > b.length) return null;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (length < 8) return null;
      const height = b.readUInt16BE(pos + 3), width = b.readUInt16BE(pos + 5);
      if (!width || !height || width > 320 || height > 320) return null;
      dimensions = true;
    } else if (marker >= 0xc0 && marker <= 0xcf &&
               marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return null;
    if (marker === 0xda) {
      if (!dimensions || pos + length >= b.length - 2) return null;
      parts.push(b.subarray(start));
      return Buffer.concat(parts);
    }
    if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe)
      parts.push(b.subarray(start, pos + length));
    pos += length;
  }
  return null;
}

export async function readLimitedPhoto(request: Request): Promise<Buffer | null> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_DOSE_PHOTO_BYTES || !request.body) return null;
  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_DOSE_PHOTO_BYTES) { await reader.cancel(); return null; }
      chunks.push(Buffer.from(value));
    }
    return sanitizeDoseJpeg(Buffer.concat(chunks));
  } finally { reader.releaseLock(); }
}

export async function saveDosePhoto(accountId: string, entryId: string, jpeg: Buffer) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [entry] = await tx.select({ status: schema.scheduleEntries.status })
      .from(schema.scheduleEntries)
      .innerJoin(schema.patientProfiles, and(
        eq(schema.patientProfiles.accountId, schema.scheduleEntries.accountId),
        eq(schema.patientProfiles.profileId, schema.scheduleEntries.profileId),
      ))
      .where(and(eq(schema.scheduleEntries.accountId, accountId),
        eq(schema.scheduleEntries.entryId, entryId),
        isNull(schema.scheduleEntries.deletedAt), isNull(schema.patientProfiles.deletedAt),
      )).for("update", { of: schema.scheduleEntries });
    if (!entry || !["TAKEN_ON_TIME", "TAKEN_LATE"].includes(entry.status)) return false;
    await tx.insert(schema.dosePhotoThumbnails).values({ accountId, entryId, jpegBase64: jpeg.toString("base64") })
      .onConflictDoUpdate({ target: [schema.dosePhotoThumbnails.accountId, schema.dosePhotoThumbnails.entryId],
        set: { jpegBase64: jpeg.toString("base64"), updatedAt: new Date() },
        setWhere: isNotNull(schema.dosePhotoThumbnails.jpegBase64) });
    return true;
  });
}

export async function readOwnerDosePhoto(accountId: string, entryId: string): Promise<Buffer | null> {
  const [row] = await getDb().select({
    data: schema.dosePhotoThumbnails.jpegBase64, status: schema.scheduleEntries.status,
  }).from(schema.dosePhotoThumbnails).innerJoin(schema.scheduleEntries, and(
    eq(schema.scheduleEntries.accountId, schema.dosePhotoThumbnails.accountId),
    eq(schema.scheduleEntries.entryId, schema.dosePhotoThumbnails.entryId),
  )).innerJoin(schema.patientProfiles, and(
    eq(schema.patientProfiles.accountId, schema.scheduleEntries.accountId),
    eq(schema.patientProfiles.profileId, schema.scheduleEntries.profileId),
  )).where(and(eq(schema.dosePhotoThumbnails.accountId, accountId),
    eq(schema.dosePhotoThumbnails.entryId, entryId), isNull(schema.scheduleEntries.deletedAt),
    isNull(schema.patientProfiles.deletedAt)));
  return row?.data && ["TAKEN_ON_TIME", "TAKEN_LATE"].includes(row.status) ? Buffer.from(row.data, "base64") : null;
}

export async function deleteOwnerDosePhoto(accountId: string, entryId: string) {
  // Retain only a tombstone so a previously authorized device cannot restore it.
  await getDb().update(schema.dosePhotoThumbnails).set({ jpegBase64: null, updatedAt: new Date() }).where(and(
    eq(schema.dosePhotoThumbnails.accountId, accountId), eq(schema.dosePhotoThumbnails.entryId, entryId),
  ));
}
