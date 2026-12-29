import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth", () => ({ auth: vi.fn().mockResolvedValue(null) }));

import { closeDbPool, getDb } from "@/server/db";
import {
  authenticateMobileRequest,
  resetRateLimitsForTests,
} from "@/server/auth/mobile-auth";
import {
  getSyncDashboardState,
  loginMobileDevice,
  registerAccount,
  revokeDeviceToken,
  updateConsentScopes,
} from "@/server/services/account-service";
import {
  createMedicine,
  deleteMedicine,
  listDoseHistory,
  listMedicines,
  logWebDoseAction,
} from "@/server/services/medication-service";
import { executeDeltaSync } from "@/server/services/sync-service";
import { createServerCaller } from "@/server/trpc/root";

async function cleanTestDb() {
  const db = getDb();
  await db.execute(
    sql`TRUNCATE TABLE sync_conflicts, sync_operations, schedule_entries, medicines, patient_profiles, sync_devices, sync_consent_scopes, accounts CASCADE`,
  );
  resetRateLimitsForTests();
}

describe("Dozync Sync Engine, Privacy Controls, and Cross-Account Isolation (PostgreSQL)", () => {
  beforeEach(async () => {
    await cleanTestDb();
  });

  afterAll(async () => {
    await closeDbPool();
  });

  it("verifies offline Android edit -> reconnect -> web visibility, duplicate delivery, and web edit -> phone visibility", async () => {
    const reg = await registerAccount({
      email: "synthetic.sync@dozync.local",
      password: "SyntheticPassword123!",
      displayName: "Alex Synthetic",
      deviceName: "Synthetic Pixel 9",
      platform: "ANDROID",
      createInitialProfile: false,
    });
    expect(reg.deviceToken).toBeTruthy();
    expect(reg.deviceId).toBeTruthy();

    const accountId = reg.account.id;
    const deviceId = reg.deviceId!;

    // 1. Offline Android edits pushed on reconnect (First Sync)
    const firstPushTs = "2026-12-29T12:00:00.000Z";
    const firstSync = await executeDeltaSync(accountId, {
      deviceId,
      sinceCursor: 0,
      isFirstSync: true,
      timezoneId: "America/New_York",
      mutations: [
        {
          idempotencyKey: "op_prof_first_001",
          entityType: "PROFILE",
          entityId: "prof_android_1",
          operation: "UPSERT",
          clientUpdatedAt: firstPushTs,
          payload: {
            profileId: "prof_android_1",
            fullName: "Alex Android (Synthetic)",
            age: 41,
            gender: "DO_NOT_SPECIFY",
            contactNumber: "+15550199999",
            allergies: "Synthetic-Allergy-Local",
            medicalConditions: "Synthetic-Condition-Local",
            isCurrentUser: true,
          },
        },
        {
          idempotencyKey: "op_med_first_001",
          entityType: "MEDICINE",
          entityId: "med_android_syntholox",
          operation: "UPSERT",
          clientUpdatedAt: firstPushTs,
          payload: {
            medicineId: "med_android_syntholox",
            profileId: "prof_android_1",
            medicationName: "Syntholox Offline",
            dosage: 500,
            dosageUnit: "MG",
            timesPerDay: 1,
            frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
            scheduledTimes: ["08:00"],
            currentStock: 29,
            refillThreshold: 5,
            autoDeductOnTake: true,
            pillShape: "OVAL",
            pillColor: "#6339B5",
            isArchived: false,
            sortOrder: 0,
          },
        },
        {
          idempotencyKey: "op_sch_first_001",
          entityType: "SCHEDULE_ENTRY",
          entityId: "med_android_syntholox_2026_12_29_08_00",
          operation: "UPSERT",
          clientUpdatedAt: firstPushTs,
          payload: {
            entryId: "med_android_syntholox_2026_12_29_08_00",
            profileId: "prof_android_1",
            medicineId: "med_android_syntholox",
            scheduledLocalDateTime: "2026-12-29T08:00",
            timezoneId: "America/New_York",
            status: "TAKEN_ON_TIME",
            takenAtUtc: "2026-12-29T13:05:00.000Z",
            takenAtLocal: "2026-12-29T08:05",
            dosage: 500,
            doseNotes: "Taken offline on phone (synthetic)",
            origin: "ANDROID_LOCAL",
            verificationSource: "LOCAL_PHOTO_VERIFIED",
          },
        },
      ],
    });

    expect(firstSync.stats.appliedCount).toBe(3);
    expect(firstSync.stats.duplicateCount).toBe(0);
    expect(firstSync.nextCursor).toBeGreaterThanOrEqual(3);

    // Verify local-by-default privacy: unconsented contact, allergies, and photo badge were stripped
    const webCaller = createServerCaller({
      accountId,
      email: reg.account.email,
      displayName: reg.account.displayName,
      role: "PATIENT",
    });

    const webProfiles = await webCaller.profile.list();
    expect(webProfiles).toHaveLength(1);
    expect(webProfiles[0]?.contactNumber).toBeNull();
    expect(webProfiles[0]?.allergies).toBeNull();
    expect(webProfiles[0]?.medicalConditions).toBeNull();

    const webMeds = await webCaller.medication.list({ profileId: "prof_android_1" });
    expect(webMeds).toHaveLength(1);
    expect(webMeds[0]?.medicationName).toBe("Syntholox Offline");

    const webHistory = await webCaller.schedule.listHistory({ profileId: "prof_android_1" });
    expect(webHistory).toHaveLength(1);
    expect(webHistory[0]?.status).toBe("TAKEN_ON_TIME");
    expect(webHistory[0]?.verificationSource).toBe("LOCAL_DEVICE_UNVERIFIED");

    // 2. Duplicate delivery of the exact same idempotency keys must be ignored
    const duplicatePush = await executeDeltaSync(accountId, {
      deviceId,
      sinceCursor: firstSync.nextCursor,
      isFirstSync: false,
      timezoneId: "America/New_York",
      mutations: [
        {
          idempotencyKey: "op_sch_first_001",
          entityType: "SCHEDULE_ENTRY",
          entityId: "med_android_syntholox_2026_12_29_08_00",
          operation: "UPSERT",
          clientUpdatedAt: firstPushTs,
          payload: {
            entryId: "med_android_syntholox_2026_12_29_08_00",
            profileId: "prof_android_1",
            medicineId: "med_android_syntholox",
            scheduledLocalDateTime: "2026-12-29T08:00",
            timezoneId: "America/New_York",
            status: "TAKEN_ON_TIME",
            dosage: 500,
            origin: "ANDROID_LOCAL",
          },
        },
      ],
    });
    expect(duplicatePush.stats.duplicateCount).toBe(1);
    expect(duplicatePush.stats.appliedCount).toBe(0);
    expect(duplicatePush.acknowledgements[0]?.status).toBe("DUPLICATE_IGNORED");

    // 3. Web edit -> Phone visibility (with WEB_SELF_REPORTED & suppressNotificationReplay=true)
    const webMed = await createMedicine(accountId, {
      profileId: "prof_android_1",
      medicationName: "Placebinol WebAdded",
      dosage: 1,
      dosageUnit: "TABLET",
      timesPerDay: 1,
      frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
      scheduledTimes: ["20:00"],
      currentStock: 14,
      refillThreshold: 5,
      autoDeductOnTake: true,
      pillShape: "CAPSULE",
      pillColor: "#10B981",
      isArchived: false,
      sortOrder: 1,
    });

    await logWebDoseAction(accountId, {
      entryId: `${webMed.medicineId}_2026_12_29_20_00`,
      profileId: "prof_android_1",
      medicineId: webMed.medicineId,
      scheduledLocalDateTime: "2026-12-29T20:00",
      timezoneId: "America/New_York",
      status: "TAKEN_ON_TIME",
      dosage: 1,
      doseNotes: "Logged from web browser (synthetic)",
    });

    const phonePull = await executeDeltaSync(accountId, {
      deviceId,
      sinceCursor: firstSync.nextCursor,
      isFirstSync: false,
      timezoneId: "America/New_York",
      mutations: [],
    });

    expect(phonePull.deltas.medicines.some((m) => m.medicationName === "Placebinol WebAdded")).toBe(
      true,
    );
    const pulledDose = phonePull.deltas.scheduleEntries.find(
      (s) => s.entryId === `${webMed.medicineId}_2026_12_29_20_00`,
    );
    expect(pulledDose?.status).toBe("TAKEN_ON_TIME");
    expect(pulledDose?.origin).toBe("WEB_PORTAL");
    expect(pulledDose?.verificationSource).toBe("WEB_SELF_REPORTED");
    expect(pulledDose?.suppressNotificationReplay).toBe(true);

    // Stock should have been deducted from 14 -> 13 atomically when web marked taken
    const updatedMed = phonePull.deltas.medicines.find((m) => m.medicineId === webMed.medicineId);
    expect(updatedMed?.currentStock).toBe(13);

    // 4. Tombstone deletion propagates to Android on next pull
    const cursorBeforeDelete = phonePull.nextCursor;
    await deleteMedicine(accountId, webMed.medicineId);

    const deletePull = await executeDeltaSync(accountId, {
      deviceId,
      sinceCursor: cursorBeforeDelete,
      isFirstSync: false,
      timezoneId: "America/New_York",
      mutations: [],
    });
    const tombstoned = deletePull.deltas.medicines.find((m) => m.medicineId === webMed.medicineId);
    expect(tombstoned?.deletedAt).not.toBeNull();
  });

  it("resolves conflicting edits deterministically and records conflict audits", async () => {
    const reg = await registerAccount({
      email: "synthetic.conflict@dozync.local",
      password: "SyntheticPassword123!",
      displayName: "Conflict Tester",
      deviceName: "Synthetic Phone",
      platform: "ANDROID",
      createInitialProfile: true,
    });
    const accountId = reg.account.id;
    const deviceId = reg.deviceId!;

    const profiles = await createServerCaller({
      accountId,
      email: reg.account.email,
      displayName: reg.account.displayName,
      role: "PATIENT",
    }).profile.list();
    const profileId = profiles[0]!.profileId;

    const med = await createMedicine(accountId, {
      profileId,
      medicationName: "Clarimex Conflict",
      dosage: 10,
      dosageUnit: "ML",
      timesPerDay: 1,
      frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
      scheduledTimes: ["09:00"],
      autoDeductOnTake: false,
      pillShape: "LIQUID",
      pillColor: "#06B6D4",
      isArchived: false,
      sortOrder: 0,
    });

    const entryId = `${med.medicineId}_2026_12_29_09_00`;

    // Web logs the dose as TAKEN_ON_TIME
    await logWebDoseAction(accountId, {
      entryId,
      profileId,
      medicineId: med.medicineId,
      scheduledLocalDateTime: "2026-12-29T09:00",
      timezoneId: "UTC",
      status: "TAKEN_ON_TIME",
      dosage: 10,
    });

    // Stale offline Android device tries to push PENDING without isUndo -> server preserves TAKEN_ON_TIME!
    const conflict1 = await executeDeltaSync(accountId, {
      deviceId,
      sinceCursor: 0,
      isFirstSync: false,
      timezoneId: "UTC",
      mutations: [
        {
          idempotencyKey: "op_conflict_stale_pending_001",
          entityType: "SCHEDULE_ENTRY",
          entityId: entryId,
          operation: "UPSERT",
          clientUpdatedAt: new Date(Date.now() + 60_000).toISOString(),
          payload: {
            entryId,
            profileId,
            medicineId: med.medicineId,
            scheduledLocalDateTime: "2026-12-29T09:00",
            timezoneId: "UTC",
            status: "PENDING",
            origin: "ANDROID_LOCAL",
          },
        },
      ],
    });

    expect(conflict1.acknowledgements[0]?.status).toBe("CONFLICT_SERVER_WINS");
    expect(conflict1.stats.conflictCount).toBe(1);

    const after1 = await listDoseHistory(accountId, { profileId });
    expect(after1[0]?.status).toBe("TAKEN_ON_TIME");

    // Newer competing terminal edit from Android (SKIPPED) wins and logs conflict audit
    const conflict2 = await executeDeltaSync(accountId, {
      deviceId,
      sinceCursor: conflict1.nextCursor,
      isFirstSync: false,
      timezoneId: "UTC",
      mutations: [
        {
          idempotencyKey: "op_conflict_competing_skip_002",
          entityType: "SCHEDULE_ENTRY",
          entityId: entryId,
          operation: "UPSERT",
          clientUpdatedAt: new Date(Date.now() + 120_000).toISOString(),
          payload: {
            entryId,
            profileId,
            medicineId: med.medicineId,
            scheduledLocalDateTime: "2026-12-29T09:00",
            timezoneId: "UTC",
            status: "SKIPPED",
            skipReason: "Doctor advised pause",
            origin: "ANDROID_LOCAL",
          },
        },
      ],
    });
    expect(conflict2.acknowledgements[0]?.status).toBe("CONFLICT_CLIENT_WINS");

    const dashboard = await getSyncDashboardState(accountId);
    expect(dashboard.unresolvedConflictCount).toBeGreaterThanOrEqual(2);
  });

  it("enforces strict cross-account ownership isolation and token revocation", async () => {
    const accountA = await registerAccount({
      email: "synthetic.a@dozync.local",
      password: "PasswordAccountA123!",
      displayName: "Account A",
      platform: "WEB",
    });
    const accountB = await registerAccount({
      email: "synthetic.b@dozync.local",
      password: "PasswordAccountB123!",
      displayName: "Account B",
      platform: "WEB",
    });

    const callerA = createServerCaller({
      accountId: accountA.account.id,
      email: accountA.account.email,
      displayName: accountA.account.displayName,
      role: "PATIENT",
    });
    const callerB = createServerCaller({
      accountId: accountB.account.id,
      email: accountB.account.email,
      displayName: accountB.account.displayName,
      role: "PATIENT",
    });

    const profileA = (await callerA.profile.list())[0]!;
    const medA = await callerA.medication.create({
      profileId: profileA.profileId,
      medicationName: "AccountA Private Med",
      dosage: 25,
      dosageUnit: "MG",
      timesPerDay: 1,
      frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
      scheduledTimes: ["08:00"],
      autoDeductOnTake: true,
      pillShape: "ROUND",
      pillColor: "#6339B5",
      isArchived: false,
      sortOrder: 0,
    });

    // Account B cannot read, edit, or delete Account A's medication
    await expect(callerB.medication.getById({ medicineId: medA.medicineId })).rejects.toThrow();
    await expect(
      callerB.medication.delete({ medicineId: medA.medicineId }),
    ).rejects.toThrow();
    const medsForB = await listMedicines(accountB.account.id);
    expect(medsForB).toHaveLength(0);

    // Consent opt-in works strictly per account
    await updateConsentScopes(accountA.account.id, {
      syncMedicationAndSchedule: true,
      syncClinicalProfileNotes: true,
      syncVerificationBadges: true,
      syncContactDetails: false,
    });

    // Device token auth + revocation
    const mobileLogin = await loginMobileDevice({
      email: "synthetic.a@dozync.local",
      password: "PasswordAccountA123!",
      deviceName: "Revoke Test Phone",
      platform: "ANDROID",
    });

    const reqBefore = new Request("http://127.0.0.1/api/v1/sync", {
      headers: { Authorization: `Bearer ${mobileLogin.deviceToken}` },
    });
    const authedBefore = await authenticateMobileRequest(reqBefore);
    expect(authedBefore?.accountId).toBe(accountA.account.id);

    const stateBefore = await getSyncDashboardState(accountA.account.id);
    const devRecord = stateBefore.devices.find((d) => d.deviceId === mobileLogin.deviceId)!;
    await revokeDeviceToken(accountA.account.id, devRecord.id);

    const authedAfter = await authenticateMobileRequest(reqBefore);
    expect(authedAfter).toBeNull();
  });
});
