import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { getServerEnv } from "@/env";
import { getDb, schema } from "@/server/db";
import { type AnalyticsRange } from "@/lib/domain/analytics-ranges";
import { DomainError } from "./account-service";
import { getAnalyticsDashboard } from "./analytics-dashboard";
import { getAnalyticsCalendarMonth, getAnalyticsDayDetails } from "./analytics-day-details";
import { dateInTimeZone } from "@/lib/domain/analytics-ranges";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function signature(id: string) {
  const key = createHmac("sha256", getServerEnv().AUTH_SECRET)
    .update("dozync:analytics-share:v1")
    .digest();
  return createHmac("sha256", key).update(id).digest("base64url");
}
export function shareToken(id: string) {
  return id + "." + signature(id);
}
export function verifyShareToken(token: string): string | null {
  // New links encode the random share UUID, not the profile or account ID.
  if (/^[A-Za-z0-9_-]{22}$/.test(token)) {
    const bytes = Buffer.from(token, "base64url");
    if (bytes.length !== 16 || bytes.toString("base64url") !== token) return null;
    const hex = bytes.toString("hex");
    const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
    return uuid.test(id) && id[14] === "4" && /[89ab]/.test(id[19]!) ? id : null;
  }
  const parts = token.split(".");
  if (
    parts.length !== 2 ||
    !uuid.test(parts[0] ?? "") ||
    !/^[A-Za-z0-9_-]{43}$/.test(parts[1] ?? "")
  )
    return null;
  const expected = Buffer.from(signature(parts[0]!));
  const received = Buffer.from(parts[1]!);
  return expected.length === received.length && timingSafeEqual(expected, received)
    ? parts[0]!
    : null;
}
export function validTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone }).format();
    return true;
  } catch {
    return false;
  }
}
async function assertOwner(accountId: string, profileId: string) {
  const db = getDb();
  const profile = await db.query.patientProfiles.findFirst({
    where: and(
      eq(schema.patientProfiles.accountId, accountId),
      eq(schema.patientProfiles.profileId, profileId),
      isNull(schema.patientProfiles.deletedAt),
    ),
    columns: { profileId: true },
  });
  if (!profile) throw new DomainError("NOT_FOUND", "Profile not found for this account.");
}
function path(id: string) {
  return "/s#" + Buffer.from(id.replace(/-/g, ""), "hex").toString("base64url");
}

export async function getAnalyticsShare(accountId: string, profileId: string) {
  await assertOwner(accountId, profileId);
  const row = await getDb().query.analyticsShares.findFirst({
    where: and(
      eq(schema.analyticsShares.accountId, accountId),
      eq(schema.analyticsShares.profileId, profileId),
    ),
  });
  return row ? { path: path(row.id) } : null;
}
export async function createAnalyticsShare(accountId: string, profileId: string, timeZone: string) {
  if (!validTimeZone(timeZone)) throw new DomainError("BAD_REQUEST", "Invalid time zone.");
  return getDb().transaction(async (tx) => {
    const scope = and(
      eq(schema.patientProfiles.accountId, accountId),
      eq(schema.patientProfiles.profileId, profileId),
      isNull(schema.patientProfiles.deletedAt),
    );
    const [profile] = await tx
      .select({ id: schema.patientProfiles.profileId })
      .from(schema.patientProfiles)
      .where(scope)
      .for("update");
    if (!profile) throw new DomainError("NOT_FOUND", "Profile not found for this account.");
    await tx
      .insert(schema.analyticsShares)
      .values({
        id: randomUUID(),
        accountId,
        profileId,
        timeZone,
      })
      .onConflictDoNothing();
    const row = await tx.query.analyticsShares.findFirst({
      where: and(
        eq(schema.analyticsShares.accountId, accountId),
        eq(schema.analyticsShares.profileId, profileId),
      ),
      columns: { id: true },
    });
    if (!row) throw new DomainError("CONFLICT", "Could not create share link.");
    return { path: path(row.id) };
  });
}
export async function revokeAnalyticsShare(accountId: string, profileId: string) {
  await assertOwner(accountId, profileId);
  await getDb()
    .delete(schema.analyticsShares)
    .where(
      and(
        eq(schema.analyticsShares.accountId, accountId),
        eq(schema.analyticsShares.profileId, profileId),
      ),
    );
  return { revoked: true };
}
export async function readAnalyticsShare(token: string, range: AnalyticsRange) {
  const id = verifyShareToken(token);
  if (!id) return null;
  const db = getDb();
  const share = await db.query.analyticsShares.findFirst({
    where: eq(schema.analyticsShares.id, id),
  });
  if (!share) return null;
  const profile = await db.query.patientProfiles.findFirst({
    where: and(
      eq(schema.patientProfiles.accountId, share.accountId),
      eq(schema.patientProfiles.profileId, share.profileId),
      isNull(schema.patientProfiles.deletedAt),
    ),
    columns: { fullName: true },
  });
  if (!profile) return null;
  const data = await getAnalyticsDashboard(
    share.accountId,
    share.profileId,
    range,
    share.timeZone,
  ).catch((error: unknown) => {
    if (error instanceof DomainError && error.code === "NOT_FOUND") return null;
    throw error;
  });
  if (!data) return null;

  // A revoke committed while the report was being assembled should suppress the response.
  const active = await db.query.analyticsShares.findFirst({
    where: eq(schema.analyticsShares.id, id),
    columns: { id: true },
  });
  if (!active) return null;
  // Share only dashboard fields, never account IDs, profile IDs, notes, contact details or internal medicine IDs.
  const { dailySeries: _dailySeries, ...summary } = data.summary;
  return {
    ...data,
    profileName: profile.fullName,
    summary: {
      ...summary,
      perMedicine: data.summary.perMedicine.map((m, index) => ({
        medicineId: String(index),
        medicationName: m.medicationName,
        pillColor: m.pillColor,
        taken: m.taken,
        missed: m.missed,
        skipped: m.skipped,
        total: m.total,
        adherenceRate: m.adherenceRate,
      })),
    },
  };
}


// Shared widgets use the same scoped calculations as the owner dashboard. Never
// return internal record IDs, notes, account identifiers, or the profile ID.
export async function readAnalyticsShareWidget(
  token: string,
  input: { kind: "calendar"; month: string } | { kind: "day"; date: string; cursor?: number },
  now = new Date(),
) {
  const id = verifyShareToken(token);
  if (!id) return null;
  const db = getDb();
  const share = await db.query.analyticsShares.findFirst({
    where: eq(schema.analyticsShares.id, id),
  });
  if (!share) return null;
  const today = dateInTimeZone(now, share.timeZone);
  if (input.kind === "day" ? input.date > today : input.month > today.slice(0, 7)) return null;
  const scope = { profileId: share.profileId, timeZone: share.timeZone };
  try {
    const result = input.kind === "calendar"
      ? await getAnalyticsCalendarMonth(share.accountId, { ...scope, month: input.month }, now)
      : await getAnalyticsDayDetails(share.accountId, { ...scope, date: input.date, cursor: input.cursor }, now);
    const active = await db.query.analyticsShares.findFirst({
      where: eq(schema.analyticsShares.id, id), columns: { id: true },
    });
    if (!active) return null;
    if (input.kind === "calendar") return result;
    if (!("entries" in result)) return null;
    return {
      ...result,
      entries: result.entries.map((entry, index) => ({
        id: String((input.cursor ?? 0) + index),
        name: entry.name, dose: entry.dose, unit: entry.unit,
        scheduled: entry.scheduled.slice(0, 19),
        recordedLocal: entry.recordedLocal && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(entry.recordedLocal)
          ? entry.recordedLocal.slice(0, 19) : null,
        timeZone: entry.timeZone, status: entry.status, minutesLate: entry.minutesLate,
      })),
    };
  } catch (error) {
    if (error instanceof DomainError && error.code === "NOT_FOUND") return null;
    throw error;
  }
}