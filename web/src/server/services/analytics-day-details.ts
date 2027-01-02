import "server-only";
import { and, asc, count, eq, gte, isNotNull, isNull, lt, notLike } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { DomainError } from "./account-service";

const PAGE_SIZE = 50;
export type DoseDetailStatus =
  | "TAKEN_ON_TIME" | "TAKEN_LATE" | "MISSED" | "SKIPPED"
  | "OVERDUE" | "PENDING" | "UNKNOWN";

export function validAnalyticsDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date >= "9999-12-31") return false;
  const parsed = new Date(date + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function localDateTime(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(now).replace(" ", "T");
}

export function doseDetailStatus(
  stored: string, scheduled: string, nowLocal: string, missedAfter: number,
): DoseDetailStatus {
  if (stored === "TAKEN_ON_TIME" || stored === "TAKEN_LATE" ||
      stored === "MISSED" || stored === "SKIPPED") return stored;
  if (stored !== "PENDING") return "UNKNOWN";
  const minutes = (Date.parse(nowLocal + "Z") - Date.parse(scheduled + "Z")) / 60_000;
  if (minutes > 0 && minutes >= missedAfter) return "MISSED";
  return minutes > 0 ? "OVERDUE" : "PENDING";
}

export async function getAnalyticsDayDetails(
  accountId: string,
  input: { profileId: string; date: string; timeZone: string; cursor?: number },
  now = new Date(),
) {
  const db = getDb();
  const profile = await db.query.patientProfiles.findFirst({
    where: and(
      eq(schema.patientProfiles.accountId, accountId),
      eq(schema.patientProfiles.profileId, input.profileId),
      isNull(schema.patientProfiles.deletedAt),
    ),
    columns: { considerMissedAfter: true },
  });
  if (!profile) throw new DomainError("NOT_FOUND", "Requested profile not found.");
  if (!validAnalyticsDate(input.date)) throw new DomainError("BAD_REQUEST", "Invalid date.");
  const end = new Date(input.date + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 1);
  const nextDate = end.toISOString().slice(0, 10);
  const cursor = input.cursor ?? 0;
  const rows = await db.select({
    entryId: schema.scheduleEntries.entryId,
    scheduled: schema.scheduleEntries.scheduledLocalDateTime,
    zone: schema.scheduleEntries.timezoneId,
    status: schema.scheduleEntries.status,
    takenAtUtc: schema.scheduleEntries.takenAtUtc,
    takenAtLocal: schema.scheduleEntries.takenAtLocal,
    dose: schema.scheduleEntries.dosage,
    medicineDose: schema.medicines.dosage,
    unit: schema.medicines.dosageUnit,
    name: schema.medicines.medicationName,
    photoEntryId: schema.dosePhotoThumbnails.entryId,
  }).from(schema.scheduleEntries).leftJoin(schema.medicines, and(
    eq(schema.scheduleEntries.accountId, schema.medicines.accountId),
    eq(schema.scheduleEntries.profileId, schema.medicines.profileId),
    eq(schema.scheduleEntries.medicineId, schema.medicines.medicineId),
  )).leftJoin(schema.dosePhotoThumbnails, and(
    eq(schema.dosePhotoThumbnails.accountId, schema.scheduleEntries.accountId),
    eq(schema.dosePhotoThumbnails.entryId, schema.scheduleEntries.entryId),
    isNotNull(schema.dosePhotoThumbnails.jpegBase64),
  )).where(and(
    eq(schema.scheduleEntries.accountId, accountId),
    eq(schema.scheduleEntries.profileId, input.profileId),
    isNull(schema.scheduleEntries.deletedAt),
    gte(schema.scheduleEntries.scheduledLocalDateTime, input.date + "T00:00"),
    lt(schema.scheduleEntries.scheduledLocalDateTime, nextDate),
    notLike(schema.scheduleEntries.entryId, "PRN\\_%"),
  )).orderBy(asc(schema.scheduleEntries.scheduledLocalDateTime), asc(schema.scheduleEntries.entryId))
    .limit(PAGE_SIZE + 1).offset(cursor);
  const nowLocal = localDateTime(now, input.timeZone);
  const missedAfter = profile.considerMissedAfter > 0 && profile.considerMissedAfter < 15
    ? profile.considerMissedAfter * 60 : profile.considerMissedAfter;
  const entries = rows.slice(0, PAGE_SIZE).map((row) => {
    let zone = row.zone || input.timeZone;
    try { new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(now); }
    catch { zone = input.timeZone; }
    const status = doseDetailStatus(row.status, row.scheduled, nowLocal, missedAfter);
    const taken = status === "TAKEN_ON_TIME" || status === "TAKEN_LATE";
    const recordedLocal = taken
      ? row.takenAtUtc ? localDateTime(row.takenAtUtc, zone) : row.takenAtLocal
      : null;
    const diff = recordedLocal
      ? (Date.parse(recordedLocal.slice(0, 19) + "Z") - Date.parse(row.scheduled.slice(0, 19) + "Z")) / 60_000
      : NaN;
    return {
      id: row.entryId, name: row.name ?? "Medication", dose: row.dose ?? row.medicineDose,
      unit: row.unit, scheduled: row.scheduled, recordedLocal, timeZone: zone, status,
      hasPhoto: taken && row.photoEntryId != null,
      minutesLate: status === "TAKEN_LATE" && Number.isFinite(diff) && diff > 0 ? Math.floor(diff) : null,
    };
  });
  return { date: input.date, entries, nextCursor: rows.length > PAGE_SIZE ? cursor + PAGE_SIZE : null };
}
export function validAnalyticsMonth(month: string): boolean {
  return /^\d{4}-\d{2}$/.test(month) && month < "9999-12" && validAnalyticsDate(month + "-01");
}

export async function getAnalyticsCalendarMonth(
  accountId: string,
  input: { profileId: string; month: string; timeZone: string },
  now = new Date(),
) {
  if (!validAnalyticsMonth(input.month)) throw new DomainError("BAD_REQUEST", "Invalid month.");
  const db = getDb();
  const profile = await db.query.patientProfiles.findFirst({
    where: and(
      eq(schema.patientProfiles.accountId, accountId),
      eq(schema.patientProfiles.profileId, input.profileId),
      isNull(schema.patientProfiles.deletedAt),
    ),
    columns: { considerMissedAfter: true },
  });
  if (!profile) throw new DomainError("NOT_FOUND", "Requested profile not found.");
  const end = new Date(input.month + "-01T00:00:00Z");
  end.setUTCMonth(end.getUTCMonth() + 1);
  const nextMonth = end.toISOString().slice(0, 10);
  const rows = await db.select({
    scheduled: schema.scheduleEntries.scheduledLocalDateTime,
    status: schema.scheduleEntries.status,
    quantity: count(),
  }).from(schema.scheduleEntries).where(and(
    eq(schema.scheduleEntries.accountId, accountId),
    eq(schema.scheduleEntries.profileId, input.profileId),
    isNull(schema.scheduleEntries.deletedAt),
    gte(schema.scheduleEntries.scheduledLocalDateTime, input.month + "-01T00:00"),
    lt(schema.scheduleEntries.scheduledLocalDateTime, nextMonth),
    notLike(schema.scheduleEntries.entryId, "PRN\\_%"),
  )).groupBy(schema.scheduleEntries.scheduledLocalDateTime, schema.scheduleEntries.status);
  const nowLocal = localDateTime(now, input.timeZone);
  const missedAfter = profile.considerMissedAfter > 0 && profile.considerMissedAfter < 15
    ? profile.considerMissedAfter * 60 : profile.considerMissedAfter;
  const days = new Map<string, {
    date: string; takenOnTime: number; takenLate: number; missed: number;
    skipped: number; overdue: number; scheduled: number; unknown: number;
  }>();
  for (const row of rows) {
    const date = row.scheduled.slice(0, 10);
    const day = days.get(date) ?? {
      date, takenOnTime: 0, takenLate: 0, missed: 0, skipped: 0,
      overdue: 0, scheduled: 0, unknown: 0,
    };
    switch (doseDetailStatus(row.status, row.scheduled, nowLocal, missedAfter)) {
      case "TAKEN_ON_TIME": day.takenOnTime += row.quantity; break;
      case "TAKEN_LATE": day.takenLate += row.quantity; break;
      case "MISSED": day.missed += row.quantity; break;
      case "SKIPPED": day.skipped += row.quantity; break;
      case "OVERDUE": day.overdue += row.quantity; break;
      case "PENDING": day.scheduled += row.quantity; break;
      default: day.unknown += row.quantity;
    }
    days.set(date, day);
  }
  return { month: input.month, days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)) };
}