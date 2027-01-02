import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
vi.mock("server-only", () => ({}));
vi.mock("@/server/auth", () => ({ auth: vi.fn().mockResolvedValue(null) }));
import { closeDbPool, getDb, schema } from "@/server/db";
import {
  createAnalyticsShare,
  getAnalyticsShare,
  readAnalyticsShare,
  readAnalyticsShareWidget,
  revokeAnalyticsShare,
  shareToken,
  verifyShareToken,
} from "@/server/services/analytics-share";
import { executeDeltaSync } from "@/server/services/sync-service";
import { deleteProfile } from "@/server/services/medication-service";
import { getAnalyticsDashboard } from "@/server/services/analytics-dashboard";
import { dateInTimeZone } from "@/lib/domain/analytics-ranges";
import { createServerCaller } from "@/server/trpc/root";

afterAll(async () => {
  await closeDbPool();
});
describe("read-only profile analytics sharing", () => {
  it("keeps one link per owned profile, reflects updates, and revokes access", async () => {
    const db = getDb();
    const a = randomUUID(),
      b = randomUUID(),
      profile = "prof_" + randomUUID();
    const medicine = "med_" + randomUUID(),
      entry = "entry_" + randomUUID();
    const today = dateInTimeZone(new Date(), "UTC");
    try {
      await db.insert(schema.accounts).values([
        {
          id: a,
          email: a + "@example.invalid",
          displayName: "Synthetic A",
          passwordHash: "not-a-login",
        },
        {
          id: b,
          email: b + "@example.invalid",
          displayName: "Synthetic B",
          passwordHash: "not-a-login",
        },
      ]);
      await db.insert(schema.patientProfiles).values({
        accountId: a,
        profileId: profile,
        fullName: "Synthetic profile",
        medicalConditions: "private note",
      });
      const sibling = "sibling_" + randomUUID();
      await db.insert(schema.patientProfiles).values([
        { accountId: a, profileId: sibling, fullName: "Private sibling" },
        { accountId: b, profileId: profile, fullName: "Other account same profile ID" },
      ]);
      const foreignLink = await createAnalyticsShare(b, profile, "UTC");
      const foreignToken = foreignLink.path.split("#").at(-1)!;
      await db.insert(schema.medicines).values({
        accountId: a,
        profileId: profile,
        medicineId: medicine,
        medicationName: "Synthetic medicine",
        dosage: 1,
        dosageUnit: "MG",
        frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
      });
      await db.insert(schema.scheduleEntries).values({
        accountId: a,
        profileId: profile,
        medicineId: medicine,
        entryId: entry,
        scheduledLocalDateTime: today + "T08:00",
        timezoneId: "UTC",
        status: "TAKEN_ON_TIME",
      });
      await expect(getAnalyticsShare(b, sibling)).rejects.toThrow();
      await expect(createAnalyticsShare(b, sibling, "UTC")).rejects.toThrow();
      await expect(revokeAnalyticsShare(b, sibling)).rejects.toThrow();
      await expect(createAnalyticsShare(a, profile, "not/a/zone")).rejects.toThrow();
      const caller = createServerCaller({
        accountId: null,
        email: null,
        displayName: null,
        role: null,
      });
      await expect(
        caller.analytics.createShare({ profileId: profile, timeZone: "UTC" }),
      ).rejects.toThrow();
      const [link, concurrent] = await Promise.all([
        createAnalyticsShare(a, profile, "UTC"),
        createAnalyticsShare(a, profile, "UTC"),
      ]);
      expect(concurrent).toEqual(link);
      expect(link.path).not.toEqual(foreignLink.path);
      expect((await readAnalyticsShare(foreignToken, "all"))?.summary.totals.totalLogged).toBe(0);
      const token = link.path.split("#").at(-1)!;
      expect(token).toHaveLength(22);
      expect(verifyShareToken(token)).toBeTruthy();
      expect(await readAnalyticsShare(shareToken(verifyShareToken(token)!), "all")).not.toBeNull();
      expect(await readAnalyticsShare(token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"), "all")).toBeNull();
      expect(await readAnalyticsShare("bad-token", "all")).toBeNull();
      const shared = await readAnalyticsShare(token, "all");
      const owner = await getAnalyticsDashboard(a, profile, "all", "UTC");
      expect(owner.lateAfterMinutes).toBe(180);
      expect(shared?.lateAfterMinutes).toBe(180);
      expect(shared?.summary.totals).toEqual(owner.summary.totals);
      expect(shared?.periods).toEqual(owner.periods);
      expect(shared?.summary.perMedicine[0]?.medicineId).toBe("0");
      expect(shared?.summary).not.toHaveProperty("dailySeries");
      expect(JSON.stringify(shared)).not.toContain("private note");
      expect(JSON.stringify(shared)).not.toContain(a);
      expect(shared?.summary.totals.takenOnTime).toBe(1);
      const sharedDay = await readAnalyticsShareWidget(token, { kind: "day", date: today });
      const sharedMonth = await readAnalyticsShareWidget(token, { kind: "calendar", month: today.slice(0, 7) });
      expect(sharedDay).toMatchObject({ entries: [{ id: "0", name: "Synthetic medicine", status: "TAKEN_ON_TIME" }] });
      expect(sharedMonth).toMatchObject({ days: [{ date: today, takenOnTime: 1 }] });
      expect(JSON.stringify(sharedDay)).not.toContain(entry);
      expect(JSON.stringify(sharedDay)).not.toContain("private note");
      expect(JSON.stringify(sharedDay)).not.toContain(profile);
      expect(JSON.stringify(await readAnalyticsShareWidget(foreignToken, { kind: "day", date: today })))
        .not.toContain("Synthetic medicine");
      expect(await readAnalyticsShareWidget("bad-token", { kind: "day", date: today })).toBeNull();
      await db
        .update(schema.scheduleEntries)
        .set({ status: "MISSED" })
        .where(
          and(eq(schema.scheduleEntries.accountId, a), eq(schema.scheduleEntries.entryId, entry)),
        );
      expect((await readAnalyticsShare(token, "all"))?.summary.totals.missed).toBe(1);
      await db.update(schema.patientProfiles).set({ considerLateAfter: 90 }).where(
        and(eq(schema.patientProfiles.accountId, a), eq(schema.patientProfiles.profileId, profile)),
      );
      expect((await getAnalyticsDashboard(a, profile, "all", "UTC")).lateAfterMinutes).toBe(90);
      expect((await readAnalyticsShare(token, "all"))?.lateAfterMinutes).toBe(90);
      await revokeAnalyticsShare(a, profile);
      expect(await readAnalyticsShare(token, "all")).toBeNull();
      expect(await readAnalyticsShareWidget(token, { kind: "day", date: today })).toBeNull();
      expect(await readAnalyticsShareWidget(token, { kind: "calendar", month: today.slice(0, 7) })).toBeNull();
      const replacement = await createAnalyticsShare(a, profile, "UTC");
      expect(replacement.path).not.toBe(link.path);
      expect(await readAnalyticsShare(token, "all")).toBeNull();
      expect(await readAnalyticsShareWidget(token, { kind: "day", date: today })).toBeNull();
      expect(await readAnalyticsShareWidget(token, { kind: "calendar", month: today.slice(0, 7) })).toBeNull();
      expect(verifyShareToken(shareToken(randomUUID()))).toBeTruthy();
      const replacementToken = replacement.path.split("#").at(-1)!;
      await deleteProfile(a, profile);
      await db
        .update(schema.patientProfiles)
        .set({ deletedAt: null })
        .where(
          and(
            eq(schema.patientProfiles.accountId, a),
            eq(schema.patientProfiles.profileId, profile),
          ),
        );
      expect(await readAnalyticsShare(replacementToken, "all")).toBeNull();
      expect(await readAnalyticsShare(foreignToken, "all")).not.toBeNull();
      const deleted = await executeDeltaSync(b, {
        deviceId: "synthetic-review-device",
        sinceCursor: 0,
        isFirstSync: false,
        timezoneId: "UTC",
        mutations: [
          {
            idempotencyKey: randomUUID(),
            entityType: "PROFILE",
            entityId: profile,
            operation: "DELETE",
            clientUpdatedAt: new Date(Date.now() + 1000).toISOString(),
          },
        ],
      });
      expect(deleted.acknowledgements[0]?.status).toBe("APPLIED");
      await db
        .update(schema.patientProfiles)
        .set({ deletedAt: null })
        .where(
          and(
            eq(schema.patientProfiles.accountId, b),
            eq(schema.patientProfiles.profileId, profile),
          ),
        );
      expect(await readAnalyticsShare(foreignToken, "all")).toBeNull();
    } finally {
      // Remove only the synthetic accounts created by this test; foreign keys cascade.
      await db.delete(schema.accounts).where(eq(schema.accounts.id, a));
      await db.delete(schema.accounts).where(eq(schema.accounts.id, b));
    }
  });
  it("matches Android decisions for overdue doses, PRN and sub-minute day boundaries", async () => {
    const db = getDb();
    const accountId = randomUUID(),
      profileId = "profile",
      medicineId = "medicine";
    try {
      await db.insert(schema.accounts).values({
        id: accountId,
        email: accountId + "@example.invalid",
        displayName: "Synthetic clock",
        passwordHash: "not-a-login",
      });
      await db.insert(schema.patientProfiles).values({
        accountId,
        profileId,
        fullName: "Synthetic clock profile",
        considerMissedAfter: 60,
      });
      await db.insert(schema.medicines).values({
        accountId,
        profileId,
        medicineId,
        medicationName: "Synthetic medicine",
        dosage: 1,
        dosageUnit: "MG",
        frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
      });
      await db.insert(schema.scheduleEntries).values(
        [
          {
            entryId: "last-minute",
            scheduledLocalDateTime: "2026-12-31T23:59:42",
            status: "TAKEN_ON_TIME",
          },
          {
            entryId: "pending-overdue",
            scheduledLocalDateTime: "2026-12-31T23:30",
            status: "PENDING",
          },
          {
            entryId: "pending-missed",
            scheduledLocalDateTime: "2026-12-31T20:00",
            status: "PENDING",
          },
          {
            entryId: "PRN_ignored",
            scheduledLocalDateTime: "2026-12-31T22:00",
            status: "TAKEN_ON_TIME",
          },
          { entryId: "tomorrow", scheduledLocalDateTime: "2027-01-01T00:00", status: "PENDING" },
        ].map((entry) => ({
          accountId,
          profileId,
          medicineId,
          timezoneId: "America/New_York",
          ...entry,
        })),
      );
      const data = await getAnalyticsDashboard(
        accountId,
        profileId,
        "7d",
        "America/New_York",
        new Date("2027-01-01T04:59:50Z"),
      );
      expect(data.summary.totals).toMatchObject({
        takenOnTime: 1,
        pending: 1,
        overdue: 1,
        missed: 1,
      });
      expect(data.summary.adherenceRate).toBe(33);
      expect(data.periods[0]?.rate).toBe(33);
      expect(data.weekly.at(-1)).toEqual({ date: "2026-12-31", rate: 33 });
    } finally {
      await db.delete(schema.accounts).where(eq(schema.accounts.id, accountId));
    }
  });
});
