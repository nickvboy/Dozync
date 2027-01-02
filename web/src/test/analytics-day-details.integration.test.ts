import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
vi.mock("server-only", () => ({}));
import { closeDbPool, getDb, schema } from "@/server/db";
import { doseDetailStatus, getAnalyticsDayDetails, validAnalyticsDate, validAnalyticsMonth, getAnalyticsCalendarMonth } from "@/server/services/analytics-day-details";

afterAll(async () => { await closeDbPool(); });

describe("daily analytics details", () => {
  it("validates dates and preserves recorded outcomes", () => {
    expect(validAnalyticsDate("2027-02-29")).toBe(false);
    expect(validAnalyticsDate("2028-02-29")).toBe(true);
    expect(doseDetailStatus("TAKEN_LATE", "2027-01-01T08:00", "2027-01-01T12:00:00", 360)).toBe("TAKEN_LATE");
    expect(doseDetailStatus("PENDING", "2027-01-01T08:00", "2027-01-01T12:00:00", 360)).toBe("OVERDUE");
    expect(doseDetailStatus("PENDING", "2027-01-01T08:00", "2027-01-01T14:00:00", 360)).toBe("MISSED");
  });

  it("scopes dose rows to the owner and paginates without exposing notes", async () => {
    const db = getDb();
    const account = randomUUID(), other = randomUUID(), profile = "profile_" + randomUUID();
    const med = "medicine_" + randomUUID(), otherMed = "medicine_" + randomUUID();
    try {
      await db.insert(schema.accounts).values([account, other].map((id) => ({
        id, email: id + "@example.invalid", displayName: "Synthetic", passwordHash: "not-a-login",
      })));
      await db.insert(schema.patientProfiles).values([account, other].map((accountId) => ({
        accountId, profileId: profile, fullName: "Synthetic profile", considerMissedAfter: 360,
      })));
      const frequency = { pattern: "DAILY" as const, isRollingInterval: false, asNeededNotifyEligible: true };
      await db.insert(schema.medicines).values([
        { accountId: account, profileId: profile, medicineId: med, medicationName: "Example medicine", dosage: 2, dosageUnit: "MG", frequency },
        { accountId: other, profileId: profile, medicineId: otherMed, medicationName: "Private other medicine", dosage: 1, dosageUnit: "MG", frequency },
      ]);
      const common = { accountId: account, profileId: profile, medicineId: med, timezoneId: "UTC", doseNotes: "Private note" };
      await db.insert(schema.scheduleEntries).values([
        { ...common, entryId: "late", scheduledLocalDateTime: "2027-01-01T13:00", status: "TAKEN_LATE", takenAtUtc: new Date("2027-01-01T16:30:00Z") },
        { ...common, entryId: "PRN_hidden", scheduledLocalDateTime: "2027-01-01T15:00", status: "TAKEN_ON_TIME" },
        { ...common, entryId: "missed", scheduledLocalDateTime: "2027-01-01T08:00", status: "PENDING" },
        ...Array.from({ length: 50 }, (_, i) => ({
          ...common, entryId: "pending-" + String(i).padStart(2, "0"),
          scheduledLocalDateTime: "2027-01-01T18:00", status: "PENDING",
        })),
        { accountId: other, profileId: profile, medicineId: otherMed, entryId: "foreign", scheduledLocalDateTime: "2027-01-01T09:00", timezoneId: "UTC", status: "TAKEN_LATE" },
      ]);
      const now = new Date("2027-01-01T18:30:00Z");
      const input = { profileId: profile, date: "2027-01-01", timeZone: "UTC" };
      expect(validAnalyticsMonth("2027-13")).toBe(false);
      const calendar = await getAnalyticsCalendarMonth(account, {
        profileId: profile, month: "2027-01", timeZone: "UTC",
      }, now);
      expect(calendar.days).toEqual([{
        date: "2027-01-01", takenOnTime: 0, takenLate: 1, missed: 1,
        skipped: 0, overdue: 50, scheduled: 0, unknown: 0,
      }]);
      await expect(getAnalyticsCalendarMonth(randomUUID(), {
        profileId: profile, month: "2027-01", timeZone: "UTC",
      }, now)).rejects.toThrow();
      const first = await getAnalyticsDayDetails(account, input, now);
      expect(first.entries).toHaveLength(50);
      expect(first.nextCursor).toBe(50);
      expect(first.entries.find((e) => e.id === "late")).toMatchObject({ status: "TAKEN_LATE", minutesLate: 210, name: "Example medicine", dose: 2, unit: "MG" });
      expect(first.entries.find((e) => e.id === "missed")?.status).toBe("MISSED");
      expect(first.entries.find((e) => e.id === "pending-00")?.status).toBe("OVERDUE");
      const second = await getAnalyticsDayDetails(account, { ...input, cursor: first.nextCursor! }, now);
      expect(second.entries).toHaveLength(2);
      expect(second.nextCursor).toBeNull();
      expect(JSON.stringify([...first.entries, ...second.entries])).not.toContain("Private");
      await expect(getAnalyticsDayDetails(randomUUID(), input, now)).rejects.toThrow();
    } finally {
      await db.delete(schema.accounts).where(eq(schema.accounts.id, account));
      await db.delete(schema.accounts).where(eq(schema.accounts.id, other));
    }
  });
});