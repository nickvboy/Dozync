import "server-only";
import { and, eq, gt, isNotNull } from "drizzle-orm";
import type { z } from "zod";
import type { MedicationStatus, SyncOrigin, VerificationSource } from "@/lib/domain/constants";
import type { syncRequestSchema } from "@/lib/domain/schemas";
import { logSyncMetadata } from "@/server/auth/mobile-auth";
import { getDb, schema } from "@/server/db";
import { getConsentScopes, nextAccountSyncRevision } from "./account-service";

type SyncRequestInput = z.infer<typeof syncRequestSchema>;

const TERMINAL_STATUSES = new Set<MedicationStatus>([
  "TAKEN_ON_TIME",
  "TAKEN_LATE",
  "SKIPPED",
]);

export interface SyncMutationAck {
  idempotencyKey: string;
  entityType: "PROFILE" | "MEDICINE" | "SCHEDULE_ENTRY";
  entityId: string;
  status:
    | "APPLIED"
    | "DUPLICATE_IGNORED"
    | "CONFLICT_CLIENT_WINS"
    | "CONFLICT_SERVER_WINS"
    | "REJECTED";
  serverRevision: number;
  reason?: string;
}

function sanitizeVerificationSource(
  origin: SyncOrigin,
  requested: VerificationSource | undefined,
  allowVerificationBadges: boolean,
): VerificationSource {
  // Web edits NEVER impersonate local photo or location verification
  if (origin === "WEB_PORTAL") {
    return "WEB_SELF_REPORTED";
  }
  if (!allowVerificationBadges) {
    return "LOCAL_DEVICE_UNVERIFIED";
  }
  return requested ?? "LOCAL_DEVICE_UNVERIFIED";
}

/**
 * Atomic, idempotent, delta synchronization engine for Dozync mobile & web clients.
 * Implements deterministic conflict resolution, tombstone deletions, consent enforcement,
 * safe first sync, and zero notification/SMS replay.
 */
export async function executeDeltaSync(accountId: string, input: SyncRequestInput) {
  const db = getDb();
  const consent = await getConsentScopes(accountId);
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const acks: SyncMutationAck[] = [];
    let appliedCount = 0;
    let duplicateCount = 0;
    let conflictCount = 0;

    const accountRow = await tx.query.accounts.findFirst({
      where: eq(schema.accounts.id, accountId),
      columns: { syncRevision: true },
    });
    let currentRevision = accountRow?.syncRevision ?? 0;

    for (const mutation of input.mutations) {
      // 1. Idempotency check (duplicate delivery protection)
      const priorOp = await tx.query.syncOperations.findFirst({
        where: and(
          eq(schema.syncOperations.accountId, accountId),
          eq(schema.syncOperations.idempotencyKey, mutation.idempotencyKey),
        ),
      });

      if (priorOp) {
        duplicateCount++;
        acks.push({
          idempotencyKey: mutation.idempotencyKey,
          entityType: mutation.entityType,
          entityId: mutation.entityId,
          status: "DUPLICATE_IGNORED",
          serverRevision: priorOp.serverRevision,
          reason: "Idempotency key already processed",
        });
        continue;
      }

      const incomingTs = new Date(mutation.clientUpdatedAt);

      if (mutation.entityType === "PROFILE") {
        const existing = await tx.query.patientProfiles.findFirst({
          where: and(
            eq(schema.patientProfiles.accountId, accountId),
            eq(schema.patientProfiles.profileId, mutation.entityId),
          ),
        });

        const hasConcurrentConflict =
          existing !== undefined &&
          mutation.baseRevision !== undefined &&
          existing.syncRevision > mutation.baseRevision &&
          existing.updatedByOrigin !== "ANDROID_LOCAL";

        if (existing && incomingTs.getTime() <= existing.clientUpdatedAt.getTime()) {
          // Server wins deterministic LWW tie-break
          if (hasConcurrentConflict || incomingTs.getTime() < existing.clientUpdatedAt.getTime()) {
            conflictCount++;
            await tx.insert(schema.syncConflicts).values({
              accountId,
              entityType: "PROFILE",
              entityId: mutation.entityId,
              winningOrigin: existing.updatedByOrigin,
              losingOrigin: "ANDROID_LOCAL",
              resolution: "SERVER_WINS_LWW",
              reason: "Server profile update had an equal or newer timestamp",
              winningTimestamp: existing.clientUpdatedAt,
              losingTimestamp: incomingTs,
            });
          }
          await tx.insert(schema.syncOperations).values({
            accountId,
            deviceId: input.deviceId,
            idempotencyKey: mutation.idempotencyKey,
            entityType: "PROFILE",
            entityId: mutation.entityId,
            outcome: "CONFLICT_SERVER_WINS",
            serverRevision: existing.syncRevision,
          });
          acks.push({
            idempotencyKey: mutation.idempotencyKey,
            entityType: "PROFILE",
            entityId: mutation.entityId,
            status: "CONFLICT_SERVER_WINS",
            serverRevision: existing.syncRevision,
            reason: "Newer server version retained",
          });
          continue;
        }

        const rev = await nextAccountSyncRevision(tx, accountId);
        currentRevision = rev;

        if (hasConcurrentConflict && existing) {
          conflictCount++;
          await tx.insert(schema.syncConflicts).values({
            accountId,
            entityType: "PROFILE",
            entityId: mutation.entityId,
            winningOrigin: "ANDROID_LOCAL",
            losingOrigin: existing.updatedByOrigin,
            resolution: "CLIENT_WINS_LWW",
            reason: "Incoming Android profile update had a newer clientUpdatedAt timestamp",
            winningTimestamp: incomingTs,
            losingTimestamp: existing.clientUpdatedAt,
          });
        }

        if (mutation.operation === "DELETE") {
          if (existing) {
            await tx
              .update(schema.patientProfiles)
              .set({
                deletedAt: incomingTs,
                syncRevision: rev,
                clientUpdatedAt: incomingTs,
                updatedByOrigin: "ANDROID_LOCAL",
                updatedAt: now,
              })
              .where(
                and(
                  eq(schema.patientProfiles.accountId, accountId),
                  eq(schema.patientProfiles.profileId, mutation.entityId),
                ),
              );
            await tx.delete(schema.analyticsShares).where(and(
              eq(schema.analyticsShares.accountId, accountId),
              eq(schema.analyticsShares.profileId, mutation.entityId),
            ));
          }
        } else if (mutation.payload) {
          const p = mutation.payload;
          const sanitizedContact = consent.syncContactDetails ? (p.contactNumber ?? null) : null;
          const sanitizedAllergies = consent.syncClinicalProfileNotes ? (p.allergies ?? null) : null;
          const sanitizedConditions = consent.syncClinicalProfileNotes
            ? (p.medicalConditions ?? null)
            : null;

          await tx
            .insert(schema.patientProfiles)
            .values({
              accountId,
              profileId: mutation.entityId,
              fullName: p.fullName,
              age: p.age,
              gender: p.gender,
              contactNumber: sanitizedContact,
              isCurrentUser: p.isCurrentUser,
              theme: p.theme ?? "SYSTEM",
              timeFormat: p.timeFormat ?? "SYSTEM",
              language: p.language ?? "SYSTEM",
              considerLateAfter: p.considerLateAfter ?? 180,
              considerMissedAfter: p.considerMissedAfter ?? 360,
              snoozeDuration: p.snoozeDuration ?? 10,
              allergies: sanitizedAllergies,
              medicalConditions: sanitizedConditions,
              naggingRemindersEnabled: p.naggingRemindersEnabled ?? false,
              naggingIntervalMinutes: p.naggingIntervalMinutes ?? 5,
              naggingMaxRepeats: p.naggingMaxRepeats ?? 3,
              alarmSound: p.alarmSound ?? "SYSTEM_DEFAULT",
              alarmDurationSeconds: p.alarmDurationSeconds ?? 0,
              allowDoseSkipping: p.allowDoseSkipping ?? false,
              allowCustomDoseTime: p.allowCustomDoseTime ?? false,
              hideAddMedicineNavButton: p.hideAddMedicineNavButton ?? false,
              allowDoseUndo: p.allowDoseUndo ?? false,
              allowDoseNotes: p.allowDoseNotes ?? false,
              promptDoseNotes: p.promptDoseNotes ?? false,
              slideActionsEnabled: p.slideActionsEnabled ?? true,
              timelineModeEnabled: p.timelineModeEnabled ?? false,
              thickerCalendarDayHighlight: p.thickerCalendarDayHighlight ?? false,
              intakeSafeguardEnabled: p.intakeSafeguardEnabled ?? false,
              intakeCountdownSeconds: p.intakeCountdownSeconds ?? 120,
              lockscreenDetailsEnabled: p.lockscreenDetailsEnabled ?? true,
              customSnoozePopupEnabled: p.customSnoozePopupEnabled ?? false,
              reminderType: p.reminderType ?? "ALARM",
              slotRollupEnabled: p.slotRollupEnabled ?? false,
              syncRevision: rev,
              clientUpdatedAt: incomingTs,
              updatedByOrigin: "ANDROID_LOCAL",
              deletedAt: null,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [schema.patientProfiles.accountId, schema.patientProfiles.profileId],
              set: {
                fullName: p.fullName,
                age: p.age,
                gender: p.gender,
                contactNumber: sanitizedContact,
                isCurrentUser: p.isCurrentUser,
                theme: p.theme ?? "SYSTEM",
                timeFormat: p.timeFormat ?? "SYSTEM",
                language: p.language ?? "SYSTEM",
                considerLateAfter: p.considerLateAfter ?? 180,
                considerMissedAfter: p.considerMissedAfter ?? 360,
                snoozeDuration: p.snoozeDuration ?? 10,
                allergies: sanitizedAllergies,
                medicalConditions: sanitizedConditions,
                allowDoseSkipping: p.allowDoseSkipping ?? false,
                allowCustomDoseTime: p.allowCustomDoseTime ?? false,
                allowDoseUndo: p.allowDoseUndo ?? false,
                allowDoseNotes: p.allowDoseNotes ?? false,
                promptDoseNotes: p.promptDoseNotes ?? false,
                timelineModeEnabled: p.timelineModeEnabled ?? false,
                thickerCalendarDayHighlight: p.thickerCalendarDayHighlight ?? false,
                reminderType: p.reminderType ?? "ALARM",
                slotRollupEnabled: p.slotRollupEnabled ?? false,
                syncRevision: rev,
                clientUpdatedAt: incomingTs,
                updatedByOrigin: "ANDROID_LOCAL",
                deletedAt: null,
                updatedAt: now,
              },
            });
        }

        const outcome = hasConcurrentConflict ? "CONFLICT_CLIENT_WINS" : "APPLIED";
        appliedCount++;
        await tx.insert(schema.syncOperations).values({
          accountId,
          deviceId: input.deviceId,
          idempotencyKey: mutation.idempotencyKey,
          entityType: "PROFILE",
          entityId: mutation.entityId,
          outcome,
          serverRevision: rev,
        });
        acks.push({
          idempotencyKey: mutation.idempotencyKey,
          entityType: "PROFILE",
          entityId: mutation.entityId,
          status: outcome,
          serverRevision: rev,
        });
      } else if (mutation.entityType === "MEDICINE") {
        const existing = await tx.query.medicines.findFirst({
          where: and(
            eq(schema.medicines.accountId, accountId),
            eq(schema.medicines.medicineId, mutation.entityId),
          ),
        });

        const hasConcurrentConflict =
          existing !== undefined &&
          mutation.baseRevision !== undefined &&
          existing.syncRevision > mutation.baseRevision &&
          existing.updatedByOrigin !== "ANDROID_LOCAL";

        if (existing && incomingTs.getTime() <= existing.clientUpdatedAt.getTime()) {
          if (hasConcurrentConflict || incomingTs.getTime() < existing.clientUpdatedAt.getTime()) {
            conflictCount++;
            await tx.insert(schema.syncConflicts).values({
              accountId,
              entityType: "MEDICINE",
              entityId: mutation.entityId,
              winningOrigin: existing.updatedByOrigin,
              losingOrigin: "ANDROID_LOCAL",
              resolution: "SERVER_WINS_LWW",
              reason: "Server medication record had an equal or newer timestamp",
              winningTimestamp: existing.clientUpdatedAt,
              losingTimestamp: incomingTs,
            });
          }
          await tx.insert(schema.syncOperations).values({
            accountId,
            deviceId: input.deviceId,
            idempotencyKey: mutation.idempotencyKey,
            entityType: "MEDICINE",
            entityId: mutation.entityId,
            outcome: "CONFLICT_SERVER_WINS",
            serverRevision: existing.syncRevision,
          });
          acks.push({
            idempotencyKey: mutation.idempotencyKey,
            entityType: "MEDICINE",
            entityId: mutation.entityId,
            status: "CONFLICT_SERVER_WINS",
            serverRevision: existing.syncRevision,
            reason: "Newer server version retained",
          });
          continue;
        }

        const rev = await nextAccountSyncRevision(tx, accountId);
        currentRevision = rev;

        if (hasConcurrentConflict && existing) {
          conflictCount++;
          await tx.insert(schema.syncConflicts).values({
            accountId,
            entityType: "MEDICINE",
            entityId: mutation.entityId,
            winningOrigin: "ANDROID_LOCAL",
            losingOrigin: existing.updatedByOrigin,
            resolution: "CLIENT_WINS_LWW",
            reason: "Incoming Android medication edit had a newer clientUpdatedAt timestamp",
            winningTimestamp: incomingTs,
            losingTimestamp: existing.clientUpdatedAt,
          });
        }

        if (mutation.operation === "DELETE") {
          if (existing) {
            await tx
              .update(schema.medicines)
              .set({
                deletedAt: incomingTs,
                syncRevision: rev,
                clientUpdatedAt: incomingTs,
                updatedByOrigin: "ANDROID_LOCAL",
                updatedAt: now,
              })
              .where(
                and(
                  eq(schema.medicines.accountId, accountId),
                  eq(schema.medicines.medicineId, mutation.entityId),
                ),
              );
          }
        } else if (mutation.payload) {
          const m = mutation.payload;
          await tx
            .insert(schema.medicines)
            .values({
              accountId,
              medicineId: mutation.entityId,
              profileId: m.profileId,
              medicationName: m.medicationName,
              dosage: m.dosage,
              dosageUnit: m.dosageUnit,
              timesPerDay: m.timesPerDay,
              frequency: m.frequency,
              scheduledTimes: m.scheduledTimes,
              currentStock: m.currentStock ?? null,
              refillThreshold: m.refillThreshold ?? null,
              autoDeductOnTake: m.autoDeductOnTake,
              notes: m.notes ?? null,
              pillShape: m.pillShape,
              pillColor: m.pillColor,
              startDate: m.startDate ?? null,
              endDate: m.endDate ?? null,
              durationDays: m.durationDays ?? null,
              isArchived: m.isArchived,
              customDosages: m.customDosages ?? null,
              reminderType: m.reminderType ?? null,
              sortOrder: m.sortOrder,
              syncRevision: rev,
              clientUpdatedAt: incomingTs,
              updatedByOrigin: "ANDROID_LOCAL",
              deletedAt: null,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [schema.medicines.accountId, schema.medicines.medicineId],
              set: {
                profileId: m.profileId,
                medicationName: m.medicationName,
                dosage: m.dosage,
                dosageUnit: m.dosageUnit,
                timesPerDay: m.timesPerDay,
                frequency: m.frequency,
                scheduledTimes: m.scheduledTimes,
                currentStock: m.currentStock ?? null,
                refillThreshold: m.refillThreshold ?? null,
                autoDeductOnTake: m.autoDeductOnTake,
                notes: m.notes ?? null,
                pillShape: m.pillShape,
                pillColor: m.pillColor,
                startDate: m.startDate ?? null,
                endDate: m.endDate ?? null,
                durationDays: m.durationDays ?? null,
                isArchived: m.isArchived,
                customDosages: m.customDosages ?? null,
                reminderType: m.reminderType ?? null,
                sortOrder: m.sortOrder,
                syncRevision: rev,
                clientUpdatedAt: incomingTs,
                updatedByOrigin: "ANDROID_LOCAL",
                deletedAt: null,
                updatedAt: now,
              },
            });
        }

        const outcome = hasConcurrentConflict ? "CONFLICT_CLIENT_WINS" : "APPLIED";
        appliedCount++;
        await tx.insert(schema.syncOperations).values({
          accountId,
          deviceId: input.deviceId,
          idempotencyKey: mutation.idempotencyKey,
          entityType: "MEDICINE",
          entityId: mutation.entityId,
          outcome,
          serverRevision: rev,
        });
        acks.push({
          idempotencyKey: mutation.idempotencyKey,
          entityType: "MEDICINE",
          entityId: mutation.entityId,
          status: outcome,
          serverRevision: rev,
        });
      } else if (mutation.entityType === "SCHEDULE_ENTRY") {
        const existing = await tx.query.scheduleEntries.findFirst({
          where: and(
            eq(schema.scheduleEntries.accountId, accountId),
            eq(schema.scheduleEntries.entryId, mutation.entityId),
          ),
        });

        const payload = mutation.payload;
        const incomingOrigin: SyncOrigin = payload?.origin ?? "ANDROID_LOCAL";
        const existingStatus = existing?.status as MedicationStatus | undefined;
        const incomingStatus = payload?.status as MedicationStatus | undefined;

        const existingIsTerminal = existingStatus ? TERMINAL_STATUSES.has(existingStatus) : false;
        const incomingIsTerminal = incomingStatus ? TERMINAL_STATUSES.has(incomingStatus) : false;

        let serverWins = false;
        let conflictReason: string | null = null;
        let resolutionLabel: string | null = null;

        if (existing && mutation.operation === "UPSERT" && payload) {
          if (existingIsTerminal && !incomingIsTerminal && !payload.isUndo) {
            // Clinical safety rule: automated PENDING/MISSED never overwrites human-logged TAKEN/SKIPPED
            serverWins = true;
            conflictReason = "Preserved terminal logged dose over non-undo pending/missed state";
            resolutionLabel = "SERVER_WINS_CLINICAL_PRECEDENCE";
          } else if (!existingIsTerminal && incomingIsTerminal) {
            // Incoming human-logged terminal dose wins over automated PENDING/MISSED
            serverWins = false;
            if (existing.origin !== incomingOrigin) {
              conflictReason = "Terminal dose log superseded pending/missed state";
              resolutionLabel = "CLIENT_WINS_CLINICAL_PRECEDENCE";
            }
          } else if (existingIsTerminal && (incomingIsTerminal || payload.isUndo)) {
            // Competing terminal edits or undo: latest clientUpdatedAt wins; exact tie prefers ANDROID_LOCAL
            const diff = incomingTs.getTime() - existing.clientUpdatedAt.getTime();
            if (diff < 0 || (diff === 0 && incomingOrigin === "WEB_PORTAL" && existing.origin === "ANDROID_LOCAL")) {
              serverWins = true;
              conflictReason = "Competing dose edit resolved in favor of newer server record";
              resolutionLabel = "SERVER_WINS_LWW";
            } else if (existing.status !== payload.status || existing.origin !== incomingOrigin) {
              conflictReason =
                diff === 0
                  ? "Exact timestamp tie resolved in favor of local Android device intake"
                  : "Competing dose edit resolved in favor of newer client record";
              resolutionLabel = "CLIENT_WINS_LWW";
            }
          } else if (incomingTs.getTime() < existing.clientUpdatedAt.getTime()) {
            serverWins = true;
            conflictReason = "Server schedule record had a newer timestamp";
            resolutionLabel = "SERVER_WINS_LWW";
          }
        }

        if (serverWins && existing) {
          conflictCount++;
          await tx.insert(schema.syncConflicts).values({
            accountId,
            entityType: "SCHEDULE_ENTRY",
            entityId: mutation.entityId,
            winningOrigin: existing.origin,
            losingOrigin: incomingOrigin,
            resolution: resolutionLabel ?? "SERVER_WINS",
            reason: conflictReason ?? "Server version preserved",
            winningTimestamp: existing.clientUpdatedAt,
            losingTimestamp: incomingTs,
          });
          await tx.insert(schema.syncOperations).values({
            accountId,
            deviceId: input.deviceId,
            idempotencyKey: mutation.idempotencyKey,
            entityType: "SCHEDULE_ENTRY",
            entityId: mutation.entityId,
            outcome: "CONFLICT_SERVER_WINS",
            serverRevision: existing.syncRevision,
          });
          acks.push({
            idempotencyKey: mutation.idempotencyKey,
            entityType: "SCHEDULE_ENTRY",
            entityId: mutation.entityId,
            status: "CONFLICT_SERVER_WINS",
            serverRevision: existing.syncRevision,
            reason: conflictReason ?? undefined,
          });
          continue;
        }

        const rev = await nextAccountSyncRevision(tx, accountId);
        currentRevision = rev;

        if (conflictReason && existing) {
          conflictCount++;
          await tx.insert(schema.syncConflicts).values({
            accountId,
            entityType: "SCHEDULE_ENTRY",
            entityId: mutation.entityId,
            winningOrigin: incomingOrigin,
            losingOrigin: existing.origin,
            resolution: resolutionLabel ?? "CLIENT_WINS",
            reason: conflictReason,
            winningTimestamp: incomingTs,
            losingTimestamp: existing.clientUpdatedAt,
          });
        }

        if (mutation.operation === "DELETE") {
          if (existing) {
            await tx
              .update(schema.scheduleEntries)
              .set({
                deletedAt: incomingTs,
                syncRevision: rev,
                clientUpdatedAt: incomingTs,
                updatedAt: now,
              })
              .where(
                and(
                  eq(schema.scheduleEntries.accountId, accountId),
                  eq(schema.scheduleEntries.entryId, mutation.entityId),
                ),
              );
          }
        } else if (payload) {
          const verificationSource = sanitizeVerificationSource(
            incomingOrigin,
            payload.verificationSource,
            consent.syncVerificationBadges,
          );
          await tx
            .insert(schema.scheduleEntries)
            .values({
              accountId,
              entryId: mutation.entityId,
              profileId: payload.profileId,
              medicineId: payload.medicineId,
              scheduledLocalDateTime: payload.scheduledLocalDateTime,
              timezoneId: payload.timezoneId,
              status: payload.status,
              takenAtUtc: payload.takenAtUtc ? new Date(payload.takenAtUtc) : null,
              takenAtLocal: payload.takenAtLocal ?? null,
              skipReason: payload.skipReason ?? null,
              dosage: payload.dosage ?? null,
              doseNotes: payload.doseNotes ?? null,
              origin: incomingOrigin,
              verificationSource,
              suppressNotificationReplay: true,
              syncRevision: rev,
              clientUpdatedAt: incomingTs,
              deletedAt: null,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [schema.scheduleEntries.accountId, schema.scheduleEntries.entryId],
              set: {
                scheduledLocalDateTime: payload.scheduledLocalDateTime,
                timezoneId: payload.timezoneId,
                status: payload.status,
                takenAtUtc: payload.takenAtUtc ? new Date(payload.takenAtUtc) : null,
                takenAtLocal: payload.takenAtLocal ?? null,
                skipReason: payload.skipReason ?? null,
                dosage: payload.dosage ?? null,
                doseNotes: payload.doseNotes ?? null,
                origin: incomingOrigin,
                verificationSource,
                suppressNotificationReplay: true,
                syncRevision: rev,
                clientUpdatedAt: incomingTs,
                deletedAt: null,
                updatedAt: now,
              },
            });
        }

        if (mutation.operation === "DELETE" ||
            (payload && payload.status !== "TAKEN_ON_TIME" && payload.status !== "TAKEN_LATE")) {
          await tx.delete(schema.dosePhotoThumbnails).where(and(
            eq(schema.dosePhotoThumbnails.accountId, accountId),
            eq(schema.dosePhotoThumbnails.entryId, mutation.entityId),
            isNotNull(schema.dosePhotoThumbnails.jpegBase64),
          ));
        }

        const outcome = conflictReason ? "CONFLICT_CLIENT_WINS" : "APPLIED";
        appliedCount++;
        await tx.insert(schema.syncOperations).values({
          accountId,
          deviceId: input.deviceId,
          idempotencyKey: mutation.idempotencyKey,
          entityType: "SCHEDULE_ENTRY",
          entityId: mutation.entityId,
          outcome,
          serverRevision: rev,
        });
        acks.push({
          idempotencyKey: mutation.idempotencyKey,
          entityType: "SCHEDULE_ENTRY",
          entityId: mutation.entityId,
          status: outcome,
          serverRevision: rev,
          reason: conflictReason ?? undefined,
        });
      }
    }

    // 2. Delta pull: everything strictly newer than sinceCursor (including soft-delete tombstones)
    // Run sequentially on the single transaction client (pg requires sequential queries per tx client)
    const profilesDelta = await tx
      .select()
      .from(schema.patientProfiles)
      .where(
        and(
          eq(schema.patientProfiles.accountId, accountId),
          gt(schema.patientProfiles.syncRevision, input.sinceCursor),
        ),
      );
    const medicinesDelta = await tx
      .select()
      .from(schema.medicines)
      .where(
        and(
          eq(schema.medicines.accountId, accountId),
          gt(schema.medicines.syncRevision, input.sinceCursor),
        ),
      );
    const schedulesDelta = await tx
      .select()
      .from(schema.scheduleEntries)
      .where(
        and(
          eq(schema.scheduleEntries.accountId, accountId),
          gt(schema.scheduleEntries.syncRevision, input.sinceCursor),
        ),
      );

    // 3. Update sync device cursor & state
    await tx
      .update(schema.syncDevices)
      .set({
        lastCursor: currentRevision,
        lastSyncedAt: now,
        syncState: conflictCount > 0 ? "SYNCED_WITH_CONFLICTS" : "SYNCED",
      })
      .where(
        and(
          eq(schema.syncDevices.accountId, accountId),
          eq(schema.syncDevices.deviceId, input.deviceId),
        ),
      );

    return {
      protocolVersion: 1,
      serverTimestamp: now.toISOString(),
      nextCursor: currentRevision,
      syncState: conflictCount > 0 ? "SYNCED_WITH_CONFLICTS" : "SYNCED",
      consentScopes: consent,
      acknowledgements: acks,
      stats: {
        appliedCount,
        duplicateCount,
        conflictCount,
      },
      deltas: {
        profiles: profilesDelta.map((p) => ({
          ...p,
          contactNumber: consent.syncContactDetails ? p.contactNumber : null,
          allergies: consent.syncClinicalProfileNotes ? p.allergies : null,
          medicalConditions: consent.syncClinicalProfileNotes ? p.medicalConditions : null,
          clientUpdatedAt: p.clientUpdatedAt.toISOString(),
          deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null,
        })),
        medicines: medicinesDelta.map((m) => ({
          ...m,
          clientUpdatedAt: m.clientUpdatedAt.toISOString(),
          deletedAt: m.deletedAt ? m.deletedAt.toISOString() : null,
        })),
        scheduleEntries: schedulesDelta.map((s) => ({
          ...s,
          takenAtUtc: s.takenAtUtc ? s.takenAtUtc.toISOString() : null,
          clientUpdatedAt: s.clientUpdatedAt.toISOString(),
          deletedAt: s.deletedAt ? s.deletedAt.toISOString() : null,
          suppressNotificationReplay: true,
        })),
      },
    };
  });

  logSyncMetadata("delta_sync_completed", {
    isFirstSync: input.isFirstSync,
    appliedCount: result.stats.appliedCount,
    duplicateCount: result.stats.duplicateCount,
    conflictCount: result.stats.conflictCount,
    pulledProfiles: result.deltas.profiles.length,
    pulledMedicines: result.deltas.medicines.length,
    pulledSchedules: result.deltas.scheduleEntries.length,
    nextCursor: result.nextCursor,
  });

  return result;
}
