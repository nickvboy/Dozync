import "dotenv/config";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { assertNotProductionDatabase } from "@/env";
import { addDaysToIsoDate, buildDeterministicEntryId, formatIsoDate } from "@/lib/domain/recurrence";
import * as schema from "./schema";

/**
 * Seeds strictly SYNTHETIC demonstration fixtures for local development.
 * Never uses real patient data or real medication names.
 */
async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required for seeding.");
  }
  assertNotProductionDatabase(databaseUrl, "seed");

  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzle(pool, { schema });

  try {
    const demoEmail = "alex.synthetic@dozync.local";
    const existing = await db.query.accounts.findFirst({
      where: eq(schema.accounts.email, demoEmail),
    });

    if (existing) {
      console.info("[dozync:seed] Synthetic demo account already exists; skipping.");
      return;
    }

    const passwordHash = await bcrypt.hash("DozyncDemo2026!", 10);
    const now = new Date();
    const todayIso = formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());

    await db.transaction(async (tx) => {
      const [account] = await tx
        .insert(schema.accounts)
        .values({
          email: demoEmail,
          passwordHash,
          displayName: "Alex Rivera (Synthetic)",
          role: "PATIENT",
          syncRevision: 10,
        })
        .returning();

      if (!account) throw new Error("Failed to create synthetic account");

      await tx.insert(schema.syncConsentScopes).values({
        accountId: account.id,
        syncMedicationAndSchedule: true,
        syncClinicalProfileNotes: true,
        syncVerificationBadges: true,
        syncContactDetails: false,
      });

      const primaryProfileId = "prof_syn_alex_001";
      const familyProfileId = "prof_syn_morgan_002";

      await tx.insert(schema.patientProfiles).values([
        {
          accountId: account.id,
          profileId: primaryProfileId,
          fullName: "Alex Rivera (Synthetic)",
          age: 42,
          gender: "DO_NOT_SPECIFY",
          contactNumber: null,
          isCurrentUser: true,
          theme: "SYSTEM",
          timeFormat: "HOUR_12",
          language: "ENGLISH",
          considerLateAfter: 180,
          considerMissedAfter: 360,
          snoozeDuration: 10,
          allergies: "Synthetic-Latex-Test",
          medicalConditions: "Synthetic Demo Regimen",
          allowDoseSkipping: true,
          allowCustomDoseTime: true,
          allowDoseUndo: true,
          allowDoseNotes: true,
          promptDoseNotes: false,
          timelineModeEnabled: false,
          slotRollupEnabled: false,
          reminderType: "ALARM",
          syncRevision: 1,
          clientUpdatedAt: now,
          updatedByOrigin: "WEB_PORTAL",
        },
        {
          accountId: account.id,
          profileId: familyProfileId,
          fullName: "Morgan Rivera (Synthetic)",
          age: 68,
          gender: "DO_NOT_SPECIFY",
          contactNumber: null,
          isCurrentUser: false,
          theme: "SYSTEM",
          timeFormat: "HOUR_12",
          language: "ENGLISH",
          considerLateAfter: 120,
          considerMissedAfter: 300,
          snoozeDuration: 15,
          allergies: "None recorded (Synthetic)",
          medicalConditions: "Synthetic Senior Care Fixture",
          allowDoseSkipping: true,
          allowCustomDoseTime: false,
          allowDoseUndo: true,
          allowDoseNotes: true,
          reminderType: "ALARM",
          syncRevision: 2,
          clientUpdatedAt: now,
          updatedByOrigin: "WEB_PORTAL",
        },
      ]);

      const med1Id = "med_syn_syntholox_001";
      const med2Id = "med_syn_placebinol_002";
      const med3Id = "med_syn_clarimex_003";
      const med4Id = "med_syn_vitadex_prn_004";
      const med5Id = "med_syn_kalmora_005";

      await tx.insert(schema.medicines).values([
        {
          accountId: account.id,
          medicineId: med1Id,
          profileId: primaryProfileId,
          medicationName: "Syntholox XR",
          dosage: 500,
          dosageUnit: "MG",
          timesPerDay: 2,
          frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
          scheduledTimes: ["08:00", "20:00"],
          currentStock: 26,
          refillThreshold: 10,
          autoDeductOnTake: true,
          notes: "Take with a light meal (synthetic fixture)",
          pillShape: "OVAL",
          pillColor: "#6339B5",
          startDate: addDaysToIsoDate(todayIso, -30),
          isArchived: false,
          sortOrder: 0,
          syncRevision: 3,
          clientUpdatedAt: now,
          updatedByOrigin: "ANDROID_LOCAL",
        },
        {
          accountId: account.id,
          medicineId: med2Id,
          profileId: primaryProfileId,
          medicationName: "Placebinol Plus",
          dosage: 1,
          dosageUnit: "TABLET",
          timesPerDay: 1,
          frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
          scheduledTimes: ["08:00"],
          currentStock: 4.5,
          refillThreshold: 7,
          autoDeductOnTake: true,
          notes: "Low stock synthetic demo",
          pillShape: "ROUND",
          pillColor: "#10B981",
          startDate: addDaysToIsoDate(todayIso, -21),
          isArchived: false,
          sortOrder: 1,
          syncRevision: 4,
          clientUpdatedAt: now,
          updatedByOrigin: "ANDROID_LOCAL",
        },
        {
          accountId: account.id,
          medicineId: med3Id,
          profileId: primaryProfileId,
          medicationName: "Clarimex Suspension",
          dosage: 10,
          dosageUnit: "ML",
          timesPerDay: 1,
          frequency: {
            pattern: "WEEKLY",
            selectedDaysOfWeek: [1, 3, 5],
            daysPerWeek: 3,
            isRollingInterval: false,
            asNeededNotifyEligible: true,
          },
          scheduledTimes: ["14:00"],
          currentStock: 120,
          refillThreshold: 30,
          autoDeductOnTake: true,
          notes: "Shake gently before measuring (synthetic)",
          pillShape: "LIQUID",
          pillColor: "#06B6D4",
          startDate: addDaysToIsoDate(todayIso, -14),
          isArchived: false,
          sortOrder: 2,
          syncRevision: 5,
          clientUpdatedAt: now,
          updatedByOrigin: "WEB_PORTAL",
        },
        {
          accountId: account.id,
          medicineId: med4Id,
          profileId: primaryProfileId,
          medicationName: "Vitadex Relief PRN",
          dosage: 1,
          dosageUnit: "CAPSULE",
          timesPerDay: 0,
          frequency: {
            pattern: "AS_NEEDED",
            asNeededIntervalHours: 6,
            isRollingInterval: false,
            asNeededNotifyEligible: true,
          },
          scheduledTimes: [],
          currentStock: 18,
          refillThreshold: 5,
          autoDeductOnTake: true,
          notes: "As-needed synthetic test capsule",
          pillShape: "CAPSULE",
          pillColor: "#F59E0B",
          isArchived: false,
          sortOrder: 3,
          syncRevision: 6,
          clientUpdatedAt: now,
          updatedByOrigin: "WEB_PORTAL",
        },
        {
          accountId: account.id,
          medicineId: med5Id,
          profileId: familyProfileId,
          medicationName: "Kalmora Spray",
          dosage: 2,
          dosageUnit: "SPRAY",
          timesPerDay: 2,
          frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
          scheduledTimes: ["09:00", "21:00"],
          currentStock: 40,
          refillThreshold: 10,
          autoDeductOnTake: true,
          notes: "Synthetic family profile spray",
          pillShape: "SPRAY",
          pillColor: "#EC4899",
          startDate: addDaysToIsoDate(todayIso, -10),
          isArchived: false,
          sortOrder: 0,
          syncRevision: 7,
          clientUpdatedAt: now,
          updatedByOrigin: "WEB_PORTAL",
        },
      ]);

      // Seed 10 days of realistic synthetic adherence history for charts & calendar
      const historyRows: (typeof schema.scheduleEntries.$inferInsert)[] = [];
      let rev = 8;
      for (let offset = -9; offset <= 0; offset++) {
        const day = addDaysToIsoDate(todayIso, offset);
        const isToday = offset === 0;

        // Syntholox 08:00
        historyRows.push({
          accountId: account.id,
          entryId: buildDeterministicEntryId(med1Id, day, "08:00"),
          profileId: primaryProfileId,
          medicineId: med1Id,
          scheduledLocalDateTime: `${day}T08:00`,
          timezoneId: "America/New_York",
          status: isToday ? "TAKEN_ON_TIME" : offset === -3 ? "TAKEN_LATE" : "TAKEN_ON_TIME",
          takenAtUtc: new Date(now.getTime() + offset * 86_400_000),
          takenAtLocal: `${day}T${offset === -3 ? "11:20" : "08:12"}`,
          dosage: 500,
          doseNotes: offset === 0 ? "Taken with breakfast (synthetic)" : null,
          origin: offset % 2 === 0 ? "ANDROID_LOCAL" : "WEB_PORTAL",
          verificationSource:
            offset % 2 === 0 ? "LOCAL_PHOTO_VERIFIED" : "WEB_SELF_REPORTED",
          suppressNotificationReplay: true,
          syncRevision: rev++,
          clientUpdatedAt: now,
        });

        // Syntholox 20:00
        historyRows.push({
          accountId: account.id,
          entryId: buildDeterministicEntryId(med1Id, day, "20:00"),
          profileId: primaryProfileId,
          medicineId: med1Id,
          scheduledLocalDateTime: `${day}T20:00`,
          timezoneId: "America/New_York",
          status: isToday
            ? "PENDING"
            : offset === -5
              ? "MISSED"
              : offset === -2
                ? "SKIPPED"
                : "TAKEN_ON_TIME",
          takenAtUtc:
            isToday || offset === -5 || offset === -2
              ? null
              : new Date(now.getTime() + offset * 86_400_000),
          takenAtLocal: isToday || offset === -5 || offset === -2 ? null : `${day}T20:08`,
          skipReason: offset === -2 ? "Doctor advised pause" : null,
          dosage: 500,
          origin: "ANDROID_LOCAL",
          verificationSource:
            isToday || offset === -5 || offset === -2
              ? "LOCAL_DEVICE_UNVERIFIED"
              : "LOCAL_LOCATION_VERIFIED",
          suppressNotificationReplay: true,
          syncRevision: rev++,
          clientUpdatedAt: now,
        });

        // Placebinol 08:00
        historyRows.push({
          accountId: account.id,
          entryId: buildDeterministicEntryId(med2Id, day, "08:00"),
          profileId: primaryProfileId,
          medicineId: med2Id,
          scheduledLocalDateTime: `${day}T08:00`,
          timezoneId: "America/New_York",
          status: isToday ? "PENDING" : offset === -4 ? "TAKEN_LATE" : "TAKEN_ON_TIME",
          takenAtUtc: isToday ? null : new Date(now.getTime() + offset * 86_400_000),
          takenAtLocal: isToday ? null : `${day}T${offset === -4 ? "11:45" : "08:05"}`,
          dosage: 1,
          origin: "WEB_PORTAL",
          verificationSource: "WEB_SELF_REPORTED",
          suppressNotificationReplay: true,
          syncRevision: rev++,
          clientUpdatedAt: now,
        });
      }

      await tx.insert(schema.scheduleEntries).values(historyRows);
      await tx
        .update(schema.accounts)
        .set({ syncRevision: rev })
        .where(eq(schema.accounts.id, account.id));
    });

    console.info("[dozync:seed] Seeded synthetic demo fixtures for alex.synthetic@dozync.local.");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[dozync:seed] Seeding failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
