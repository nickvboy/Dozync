import "server-only";
import { analyticsStartDate } from "@/lib/domain/analytics-ranges";
import crypto from "crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import type { DosageUnit, MedicationStatus, PillShape } from "@/lib/domain/constants";
import {
  addDaysToIsoDate,
  calculateRefillQuantity,
  formatIsoDate,
  generateScheduleSlots,
  getStockDeductionAmount,
  isLowStock,
  type MedicineLike,
} from "@/lib/domain/recurrence";
import type {
  medicineCreateSchema,
  medicineUpdateSchema,
  profileCreateSchema,
  profileUpdateSchema,
  scheduleEntryActionSchema,
} from "@/lib/domain/schemas";
import type { z } from "zod";
import { getDb, schema } from "@/server/db";
import { DomainError, getConsentScopes, nextAccountSyncRevision } from "./account-service";

type ProfileCreateInput = z.infer<typeof profileCreateSchema>;
type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;
type MedicineCreateInput = z.infer<typeof medicineCreateSchema>;
type MedicineUpdateInput = z.infer<typeof medicineUpdateSchema>;
type DoseActionInput = z.infer<typeof scheduleEntryActionSchema>;

function toMedicineLike(row: typeof schema.medicines.$inferSelect): MedicineLike {
  return {
    medicineId: row.medicineId,
    profileId: row.profileId,
    medicationName: row.medicationName,
    dosage: row.dosage,
    dosageUnit: row.dosageUnit as DosageUnit,
    timesPerDay: row.timesPerDay,
    frequency: row.frequency,
    scheduledTimes: row.scheduledTimes,
    pillShape: row.pillShape as PillShape,
    pillColor: row.pillColor,
    currentStock: row.currentStock,
    refillThreshold: row.refillThreshold,
    autoDeductOnTake: row.autoDeductOnTake,
    startDate: row.startDate,
    endDate: row.endDate,
    isArchived: row.isArchived,
    customDosages: row.customDosages,
  };
}

// ---------------------------------------------------------------------------
// Profiles
// ---------------------------------------------------------------------------

export async function listProfiles(accountId: string) {
  const db = getDb();
  return db
    .select()
    .from(schema.patientProfiles)
    .where(and(eq(schema.patientProfiles.accountId, accountId), isNull(schema.patientProfiles.deletedAt)))
    .orderBy(desc(schema.patientProfiles.isCurrentUser), asc(schema.patientProfiles.createdAt));
}

export async function getActiveOrFirstProfile(accountId: string, requestedProfileId?: string) {
  const profiles = await listProfiles(accountId);
  if (profiles.length === 0) return null;
  if (requestedProfileId) {
    const matched = profiles.find((p) => p.profileId === requestedProfileId);
    if (!matched) {
      throw new DomainError("NOT_FOUND", "Requested profile not found for this account.");
    }
    return matched;
  }
  return profiles.find((p) => p.isCurrentUser) ?? profiles[0] ?? null;
}

export async function createProfile(accountId: string, input: ProfileCreateInput) {
  const db = getDb();
  const consent = await getConsentScopes(accountId);
  const profileId = input.profileId ?? `prof_${crypto.randomUUID()}`;
  const now = new Date();

  return db.transaction(async (tx) => {
    const rev = await nextAccountSyncRevision(tx, accountId);

    if (input.isCurrentUser) {
      await tx
        .update(schema.patientProfiles)
        .set({ isCurrentUser: false, syncRevision: rev, updatedAt: now })
        .where(
          and(
            eq(schema.patientProfiles.accountId, accountId),
            isNull(schema.patientProfiles.deletedAt),
          ),
        );
    }

    const [created] = await tx
      .insert(schema.patientProfiles)
      .values({
        accountId,
        profileId,
        fullName: input.fullName,
        age: input.age,
        gender: input.gender,
        contactNumber: consent.syncContactDetails ? (input.contactNumber ?? null) : null,
        isCurrentUser: input.isCurrentUser,
        theme: input.theme ?? "SYSTEM",
        timeFormat: input.timeFormat ?? "SYSTEM",
        language: input.language ?? "SYSTEM",
        considerLateAfter: input.considerLateAfter ?? 180,
        considerMissedAfter: input.considerMissedAfter ?? 360,
        snoozeDuration: input.snoozeDuration ?? 10,
        allergies: consent.syncClinicalProfileNotes ? (input.allergies ?? null) : null,
        medicalConditions: consent.syncClinicalProfileNotes
          ? (input.medicalConditions ?? null)
          : null,
        allowDoseSkipping: input.allowDoseSkipping ?? false,
        allowCustomDoseTime: input.allowCustomDoseTime ?? false,
        hideAddMedicineNavButton: input.hideAddMedicineNavButton ?? false,
        allowDoseUndo: input.allowDoseUndo ?? false,
        allowDoseNotes: input.allowDoseNotes ?? false,
        promptDoseNotes: input.promptDoseNotes ?? false,
        slideActionsEnabled: input.slideActionsEnabled ?? true,
        timelineModeEnabled: input.timelineModeEnabled ?? false,
        thickerCalendarDayHighlight: input.thickerCalendarDayHighlight ?? false,
        intakeSafeguardEnabled: input.intakeSafeguardEnabled ?? false,
        intakeCountdownSeconds: input.intakeCountdownSeconds ?? 120,
        lockscreenDetailsEnabled: input.lockscreenDetailsEnabled ?? true,
        customSnoozePopupEnabled: input.customSnoozePopupEnabled ?? false,
        reminderType: input.reminderType ?? "ALARM",
        slotRollupEnabled: input.slotRollupEnabled ?? false,
        syncRevision: rev,
        clientUpdatedAt: now,
        updatedByOrigin: "WEB_PORTAL",
      })
      .returning();

    return created!;
  });
}

export async function updateProfile(accountId: string, input: ProfileUpdateInput) {
  const db = getDb();
  const consent = await getConsentScopes(accountId);
  const now = new Date();

  return db.transaction(async (tx) => {
    const existing = await tx.query.patientProfiles.findFirst({
      where: and(
        eq(schema.patientProfiles.accountId, accountId),
        eq(schema.patientProfiles.profileId, input.profileId),
        isNull(schema.patientProfiles.deletedAt),
      ),
    });

    if (!existing) {
      throw new DomainError("NOT_FOUND", "Profile not found.");
    }

    const rev = await nextAccountSyncRevision(tx, accountId);

    if (input.isCurrentUser === true) {
      await tx
        .update(schema.patientProfiles)
        .set({ isCurrentUser: false, syncRevision: rev, updatedAt: now })
        .where(
          and(
            eq(schema.patientProfiles.accountId, accountId),
            isNull(schema.patientProfiles.deletedAt),
          ),
        );
    }

    const { profileId: _pid, ...rest } = input;
    const sanitized: Record<string, unknown> = {
      ...rest,
      syncRevision: rev,
      clientUpdatedAt: now,
      updatedByOrigin: "WEB_PORTAL",
      updatedAt: now,
    };

    if (!consent.syncContactDetails && "contactNumber" in sanitized) {
      sanitized.contactNumber = null;
    }
    if (!consent.syncClinicalProfileNotes) {
      if ("allergies" in sanitized) sanitized.allergies = null;
      if ("medicalConditions" in sanitized) sanitized.medicalConditions = null;
    }

    const [updated] = await tx
      .update(schema.patientProfiles)
      .set(sanitized)
      .where(
        and(
          eq(schema.patientProfiles.accountId, accountId),
          eq(schema.patientProfiles.profileId, input.profileId),
        ),
      )
      .returning();

    return updated!;
  });
}

export async function deleteProfile(accountId: string, profileId: string) {
  const db = getDb();
  const now = new Date();

  return db.transaction(async (tx) => {
    const activeProfiles = await tx
      .select({ profileId: schema.patientProfiles.profileId })
      .from(schema.patientProfiles)
      .where(
        and(
          eq(schema.patientProfiles.accountId, accountId),
          isNull(schema.patientProfiles.deletedAt),
        ),
      );

    if (!activeProfiles.some((p) => p.profileId === profileId)) {
      throw new DomainError("NOT_FOUND", "Profile not found.");
    }
    if (activeProfiles.length <= 1) {
      throw new DomainError("BAD_REQUEST", "Cannot delete the last remaining profile.");
    }

    const rev = await nextAccountSyncRevision(tx, accountId);

    await tx
      .update(schema.patientProfiles)
      .set({
        deletedAt: now,
        isCurrentUser: false,
        syncRevision: rev,
        clientUpdatedAt: now,
        updatedByOrigin: "WEB_PORTAL",
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.patientProfiles.accountId, accountId),
          eq(schema.patientProfiles.profileId, profileId),
        ),
      );

    await tx.delete(schema.analyticsShares).where(and(
      eq(schema.analyticsShares.accountId, accountId),
      eq(schema.analyticsShares.profileId, profileId),
    ));

    // Tombstone child medicines & schedule entries for clean offline propagation
    await tx
      .update(schema.medicines)
      .set({
        deletedAt: now,
        syncRevision: rev,
        clientUpdatedAt: now,
        updatedByOrigin: "WEB_PORTAL",
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.medicines.accountId, accountId),
          eq(schema.medicines.profileId, profileId),
          isNull(schema.medicines.deletedAt),
        ),
      );

    await tx
      .update(schema.scheduleEntries)
      .set({
        deletedAt: now,
        syncRevision: rev,
        clientUpdatedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.scheduleEntries.accountId, accountId),
          eq(schema.scheduleEntries.profileId, profileId),
          isNull(schema.scheduleEntries.deletedAt),
        ),
      );

    const fallback = activeProfiles.find((p) => p.profileId !== profileId);
    if (fallback) {
      await tx
        .update(schema.patientProfiles)
        .set({ isCurrentUser: true, syncRevision: rev, updatedAt: now })
        .where(
          and(
            eq(schema.patientProfiles.accountId, accountId),
            eq(schema.patientProfiles.profileId, fallback.profileId),
          ),
        );
    }

    return { deletedProfileId: profileId, syncRevision: rev };
  });
}

// ---------------------------------------------------------------------------
// Medicines
// ---------------------------------------------------------------------------

export async function listMedicines(
  accountId: string,
  options?: { profileId?: string; includeArchived?: boolean; search?: string },
) {
  const db = getDb();
  const conditions = [
    eq(schema.medicines.accountId, accountId),
    isNull(schema.medicines.deletedAt),
  ];

  if (options?.profileId) {
    conditions.push(eq(schema.medicines.profileId, options.profileId));
  }
  if (options?.includeArchived === false) {
    conditions.push(eq(schema.medicines.isArchived, false));
  }

  const rows = await db
    .select()
    .from(schema.medicines)
    .where(and(...conditions))
    .orderBy(asc(schema.medicines.sortOrder), asc(schema.medicines.medicationName));

  const query = options?.search?.trim().toLowerCase();
  const filtered = query
    ? rows.filter(
        (m) =>
          m.medicationName.toLowerCase().includes(query) ||
          (m.notes ?? "").toLowerCase().includes(query),
      )
    : rows;

  return filtered.map((m) => ({
    ...m,
    lowStock: isLowStock(toMedicineLike(m)),
  }));
}

export async function getMedicineById(accountId: string, medicineId: string) {
  const db = getDb();
  const med = await db.query.medicines.findFirst({
    where: and(
      eq(schema.medicines.accountId, accountId),
      eq(schema.medicines.medicineId, medicineId),
      isNull(schema.medicines.deletedAt),
    ),
  });
  if (!med) {
    throw new DomainError("NOT_FOUND", "Medication not found.");
  }
  return med;
}

export async function createMedicine(accountId: string, input: MedicineCreateInput) {
  const db = getDb();
  const now = new Date();
  const medicineId = input.medicineId ?? `med_${crypto.randomUUID()}`;

  return db.transaction(async (tx) => {
    const profile = await tx.query.patientProfiles.findFirst({
      where: and(
        eq(schema.patientProfiles.accountId, accountId),
        eq(schema.patientProfiles.profileId, input.profileId),
        isNull(schema.patientProfiles.deletedAt),
      ),
    });
    if (!profile) {
      throw new DomainError("NOT_FOUND", "Target profile does not exist.");
    }

    const rev = await nextAccountSyncRevision(tx, accountId);

    const [created] = await tx
      .insert(schema.medicines)
      .values({
        accountId,
        medicineId,
        profileId: input.profileId,
        medicationName: input.medicationName,
        dosage: input.dosage,
        dosageUnit: input.dosageUnit,
        timesPerDay: input.timesPerDay,
        frequency: input.frequency,
        scheduledTimes: input.scheduledTimes,
        currentStock: input.currentStock ?? null,
        refillThreshold: input.refillThreshold ?? null,
        autoDeductOnTake: input.autoDeductOnTake,
        notes: input.notes ?? null,
        pillShape: input.pillShape,
        pillColor: input.pillColor,
        startDate: input.startDate ?? null,
        endDate: input.endDate ?? null,
        durationDays: input.durationDays ?? null,
        isArchived: input.isArchived,
        customDosages: input.customDosages ?? null,
        reminderType: input.reminderType ?? null,
        sortOrder: input.sortOrder,
        syncRevision: rev,
        clientUpdatedAt: now,
        updatedByOrigin: "WEB_PORTAL",
      })
      .returning();

    return created!;
  });
}

export async function updateMedicine(accountId: string, input: MedicineUpdateInput) {
  const db = getDb();
  const now = new Date();

  return db.transaction(async (tx) => {
    const existing = await tx.query.medicines.findFirst({
      where: and(
        eq(schema.medicines.accountId, accountId),
        eq(schema.medicines.medicineId, input.medicineId),
        isNull(schema.medicines.deletedAt),
      ),
    });
    if (!existing) {
      throw new DomainError("NOT_FOUND", "Medication not found.");
    }

    const rev = await nextAccountSyncRevision(tx, accountId);
    const { medicineId: _mid, ...rest } = input;

    const [updated] = await tx
      .update(schema.medicines)
      .set({
        ...rest,
        syncRevision: rev,
        clientUpdatedAt: now,
        updatedByOrigin: "WEB_PORTAL",
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.medicines.accountId, accountId),
          eq(schema.medicines.medicineId, input.medicineId),
        ),
      )
      .returning();

    return updated!;
  });
}

export async function refillMedicineStock(
  accountId: string,
  medicineId: string,
  addedAmount: number,
) {
  if (addedAmount <= 0) {
    throw new DomainError("BAD_REQUEST", "Refill amount must be positive.");
  }
  const db = getDb();
  const now = new Date();

  return db.transaction(async (tx) => {
    const existing = await tx.query.medicines.findFirst({
      where: and(
        eq(schema.medicines.accountId, accountId),
        eq(schema.medicines.medicineId, medicineId),
        isNull(schema.medicines.deletedAt),
      ),
    });
    if (!existing) {
      throw new DomainError("NOT_FOUND", "Medication not found.");
    }

    const rev = await nextAccountSyncRevision(tx, accountId);
    const nextStock = Number(((existing.currentStock ?? 0) + addedAmount).toFixed(2));

    const [updated] = await tx
      .update(schema.medicines)
      .set({
        currentStock: nextStock,
        syncRevision: rev,
        clientUpdatedAt: now,
        updatedByOrigin: "WEB_PORTAL",
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.medicines.accountId, accountId),
          eq(schema.medicines.medicineId, medicineId),
        ),
      )
      .returning();

    return updated!;
  });
}

export async function bulkSetArchiveMedicines(
  accountId: string,
  medicineIds: string[],
  isArchived: boolean,
) {
  if (medicineIds.length === 0) return { updatedCount: 0 };
  const db = getDb();
  const now = new Date();

  return db.transaction(async (tx) => {
    const rev = await nextAccountSyncRevision(tx, accountId);
    const updated = await tx
      .update(schema.medicines)
      .set({
        isArchived,
        syncRevision: rev,
        clientUpdatedAt: now,
        updatedByOrigin: "WEB_PORTAL",
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.medicines.accountId, accountId),
          inArray(schema.medicines.medicineId, medicineIds),
          isNull(schema.medicines.deletedAt),
        ),
      )
      .returning({ medicineId: schema.medicines.medicineId });

    return { updatedCount: updated.length, syncRevision: rev };
  });
}

export async function deleteMedicine(accountId: string, medicineId: string) {
  const db = getDb();
  const now = new Date();

  return db.transaction(async (tx) => {
    const existing = await tx.query.medicines.findFirst({
      where: and(
        eq(schema.medicines.accountId, accountId),
        eq(schema.medicines.medicineId, medicineId),
        isNull(schema.medicines.deletedAt),
      ),
    });
    if (!existing) {
      throw new DomainError("NOT_FOUND", "Medication not found.");
    }

    const rev = await nextAccountSyncRevision(tx, accountId);

    await tx
      .update(schema.medicines)
      .set({
        deletedAt: now,
        syncRevision: rev,
        clientUpdatedAt: now,
        updatedByOrigin: "WEB_PORTAL",
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.medicines.accountId, accountId),
          eq(schema.medicines.medicineId, medicineId),
        ),
      );

    // Tombstone future pending schedule entries while preserving completed historical logs
    await tx
      .update(schema.scheduleEntries)
      .set({
        deletedAt: now,
        syncRevision: rev,
        clientUpdatedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.scheduleEntries.accountId, accountId),
          eq(schema.scheduleEntries.medicineId, medicineId),
          eq(schema.scheduleEntries.status, "PENDING"),
          isNull(schema.scheduleEntries.deletedAt),
        ),
      );

    return { deletedMedicineId: medicineId, syncRevision: rev };
  });
}

// ---------------------------------------------------------------------------
// Schedules & Dose History
// ---------------------------------------------------------------------------

export interface HydratedScheduleItem {
  entryId: string;
  profileId: string;
  medicineId: string;
  medicationName: string;
  dosage: number;
  dosageUnit: DosageUnit;
  pillShape: PillShape;
  pillColor: string;
  medicineNotes: string | null;
  currentStock: number | null;
  refillThreshold: number | null;
  lowStock: boolean;
  isPrn: boolean;
  scheduledLocalDateTime: string;
  timezoneId: string;
  status: MedicationStatus;
  takenAtUtc: string | null;
  takenAtLocal: string | null;
  skipReason: string | null;
  doseNotes: string | null;
  origin: string;
  verificationSource: string;
  isProjected: boolean;
  hasPhoto: boolean;
}

/**
 * Merges persisted schedule_entries with recurrence-projected PENDING slots across [startDate, endDate]
 * so the dashboard and calendar always show complete daily schedules even before an entry is logged.
 */
export async function getScheduleForRange(
  accountId: string,
  input: { profileId: string; startDate: string; endDate: string },
): Promise<HydratedScheduleItem[]> {
  const db = getDb();

  const [meds, persisted] = await Promise.all([
    db
      .select()
      .from(schema.medicines)
      .where(
        and(
          eq(schema.medicines.accountId, accountId),
          eq(schema.medicines.profileId, input.profileId),
          isNull(schema.medicines.deletedAt),
        ),
      ),
    db
      .select({ entry: schema.scheduleEntries, photoEntryId: schema.dosePhotoThumbnails.entryId })
      .from(schema.scheduleEntries)
      .leftJoin(schema.dosePhotoThumbnails, and(
        eq(schema.dosePhotoThumbnails.accountId, schema.scheduleEntries.accountId),
        eq(schema.dosePhotoThumbnails.entryId, schema.scheduleEntries.entryId),
        isNotNull(schema.dosePhotoThumbnails.jpegBase64),
      ))
      .where(
        and(
          eq(schema.scheduleEntries.accountId, accountId),
          eq(schema.scheduleEntries.profileId, input.profileId),
          isNull(schema.scheduleEntries.deletedAt),
          gte(schema.scheduleEntries.scheduledLocalDateTime, `${input.startDate}T00:00`),
          lte(schema.scheduleEntries.scheduledLocalDateTime, `${input.endDate}T23:59`),
        ),
      ),
  ]);

  const medById = new Map(meds.map((m) => [m.medicineId, m]));
  const itemsById = new Map<string, HydratedScheduleItem>();

  // 1. Add projected slots for active scheduled medicines
  for (const med of meds) {
    if (med.isArchived) continue;
    const medLike = toMedicineLike(med);
    const projected = generateScheduleSlots(medLike, input.startDate, input.endDate);
    for (const slot of projected) {
      itemsById.set(slot.entryId, {
        entryId: slot.entryId,
        profileId: med.profileId,
        medicineId: med.medicineId,
        medicationName: med.medicationName,
        dosage: slot.dosage,
        dosageUnit: med.dosageUnit as DosageUnit,
        pillShape: med.pillShape as PillShape,
        pillColor: med.pillColor,
        medicineNotes: med.notes,
        currentStock: med.currentStock,
        refillThreshold: med.refillThreshold,
        lowStock: isLowStock(medLike, slot.scheduledLocalDateTime.slice(11, 16)),
        isPrn: med.frequency.pattern === "AS_NEEDED",
        scheduledLocalDateTime: slot.scheduledLocalDateTime,
        timezoneId: "UTC",
        status: "PENDING",
        takenAtUtc: null,
        takenAtLocal: null,
        skipReason: null,
        doseNotes: null,
        origin: "WEB_PORTAL",
        verificationSource: "WEB_SELF_REPORTED",
        isProjected: true,
        hasPhoto: false,
      });
    }
  }

  // 2. Overlay persisted entries (including synced Android history and PRN logs)
  for (const { entry, photoEntryId } of persisted) {
    const med = medById.get(entry.medicineId);
    if (!med) continue;
    const medLike = toMedicineLike(med);
    itemsById.set(entry.entryId, {
      entryId: entry.entryId,
      profileId: entry.profileId,
      medicineId: entry.medicineId,
      medicationName: med.medicationName,
      dosage: entry.dosage ?? med.dosage,
      dosageUnit: med.dosageUnit as DosageUnit,
      pillShape: med.pillShape as PillShape,
      pillColor: med.pillColor,
      medicineNotes: med.notes,
      currentStock: med.currentStock,
      refillThreshold: med.refillThreshold,
      lowStock: isLowStock(medLike, entry.scheduledLocalDateTime.slice(11, 16)),
      isPrn: med.frequency.pattern === "AS_NEEDED",
      scheduledLocalDateTime: entry.scheduledLocalDateTime,
      timezoneId: entry.timezoneId,
      status: entry.status as MedicationStatus,
      takenAtUtc: entry.takenAtUtc ? entry.takenAtUtc.toISOString() : null,
      takenAtLocal: entry.takenAtLocal,
      skipReason: entry.skipReason,
      doseNotes: entry.doseNotes,
      origin: entry.origin,
      verificationSource: entry.verificationSource,
      isProjected: false,
      hasPhoto: photoEntryId != null && (entry.status === "TAKEN_ON_TIME" || entry.status === "TAKEN_LATE"),
    });
  }

  return Array.from(itemsById.values()).sort((a, b) =>
    a.scheduledLocalDateTime.localeCompare(b.scheduledLocalDateTime),
  );
}

export async function listDoseHistory(
  accountId: string,
  input: {
    profileId?: string;
    status?: MedicationStatus;
    search?: string;
    limit?: number;
    offset?: number;
  },
) {
  const db = getDb();
  const limit = Math.min(200, Math.max(1, input.limit ?? 50));
  const offset = Math.max(0, input.offset ?? 0);

  const conditions = [
    eq(schema.scheduleEntries.accountId, accountId),
    isNull(schema.scheduleEntries.deletedAt),
  ];

  if (input.profileId) {
    conditions.push(eq(schema.scheduleEntries.profileId, input.profileId));
  }
  if (input.status) {
    conditions.push(eq(schema.scheduleEntries.status, input.status));
  }

  const rows = await db
    .select({
      entry: schema.scheduleEntries,
      medicine: schema.medicines,
    })
    .from(schema.scheduleEntries)
    .innerJoin(
      schema.medicines,
      and(
        eq(schema.medicines.accountId, schema.scheduleEntries.accountId),
        eq(schema.medicines.medicineId, schema.scheduleEntries.medicineId),
      ),
    )
    .where(and(...conditions))
    .orderBy(desc(schema.scheduleEntries.scheduledLocalDateTime))
    .limit(limit)
    .offset(offset);

  const q = input.search?.trim().toLowerCase();
  const filtered = q
    ? rows.filter(
        ({ entry, medicine }) =>
          medicine.medicationName.toLowerCase().includes(q) ||
          (entry.doseNotes ?? "").toLowerCase().includes(q) ||
          (entry.skipReason ?? "").toLowerCase().includes(q),
      )
    : rows;

  return filtered.map(({ entry, medicine }) => ({
    entryId: entry.entryId,
    profileId: entry.profileId,
    medicineId: entry.medicineId,
    medicationName: medicine.medicationName,
    dosage: entry.dosage ?? medicine.dosage,
    dosageUnit: medicine.dosageUnit as DosageUnit,
    pillShape: medicine.pillShape as PillShape,
    pillColor: medicine.pillColor,
    scheduledLocalDateTime: entry.scheduledLocalDateTime,
    timezoneId: entry.timezoneId,
    status: entry.status as MedicationStatus,
    takenAtUtc: entry.takenAtUtc ? entry.takenAtUtc.toISOString() : null,
    takenAtLocal: entry.takenAtLocal,
    skipReason: entry.skipReason,
    doseNotes: entry.doseNotes,
    origin: entry.origin,
    verificationSource: entry.verificationSource,
    clientUpdatedAt: entry.clientUpdatedAt.toISOString(),
  }));
}

/**
 * Logs a dose action from the Web Portal (Take, Mark Late, Skip, Undo, Update Note, or Log PRN).
 * Always enforces verification honesty (WEB_SELF_REPORTED) and stock deduction/restoration.
 */
export async function logWebDoseAction(accountId: string, input: DoseActionInput) {
  const db = getDb();
  const now = new Date();

  return db.transaction(async (tx) => {
    const med = await tx.query.medicines.findFirst({
      where: and(
        eq(schema.medicines.accountId, accountId),
        eq(schema.medicines.medicineId, input.medicineId),
        eq(schema.medicines.profileId, input.profileId),
        isNull(schema.medicines.deletedAt),
      ),
    });

    if (!med) {
      throw new DomainError("NOT_FOUND", "Medication not found for this profile.");
    }

    const existing = await tx.query.scheduleEntries.findFirst({
      where: and(
        eq(schema.scheduleEntries.accountId, accountId),
        eq(schema.scheduleEntries.entryId, input.entryId),
      ),
    });

    const wasTaken =
      existing?.status === "TAKEN_ON_TIME" || existing?.status === "TAKEN_LATE";
    const willBeTaken =
      input.status === "TAKEN_ON_TIME" || input.status === "TAKEN_LATE";

    const rev = await nextAccountSyncRevision(tx, accountId);

    // Adjust stock atomically when transitioning into or out of a taken state
    if (med.autoDeductOnTake && med.currentStock !== null && wasTaken !== willBeTaken) {
      const timeHHmm = input.scheduledLocalDateTime.slice(11, 16);
      const deduction = getStockDeductionAmount(
        toMedicineLike(med),
        timeHHmm,
        input.dosage ?? existing?.dosage ?? null,
      );
      const nextStock = willBeTaken
        ? Math.max(0, Number((med.currentStock - deduction).toFixed(2)))
        : Number((med.currentStock + deduction).toFixed(2));

      await tx
        .update(schema.medicines)
        .set({
          currentStock: nextStock,
          syncRevision: rev,
          clientUpdatedAt: now,
          updatedByOrigin: "WEB_PORTAL",
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.medicines.accountId, accountId),
            eq(schema.medicines.medicineId, med.medicineId),
          ),
        );
    }

    const takenAtUtc = willBeTaken
      ? input.takenAtUtc
        ? new Date(input.takenAtUtc)
        : now
      : null;

    const takenAtLocal = willBeTaken
      ? (input.takenAtLocal ?? input.scheduledLocalDateTime)
      : null;

    // Web actions ALWAYS tag origin=WEB_PORTAL and verificationSource=WEB_SELF_REPORTED
    const [saved] = await tx
      .insert(schema.scheduleEntries)
      .values({
        accountId,
        entryId: input.entryId,
        profileId: input.profileId,
        medicineId: input.medicineId,
        scheduledLocalDateTime: input.scheduledLocalDateTime,
        timezoneId: input.timezoneId,
        status: input.status,
        takenAtUtc,
        takenAtLocal,
        skipReason: input.status === "SKIPPED" ? (input.skipReason ?? null) : null,
        dosage: input.dosage ?? existing?.dosage ?? med.dosage,
        doseNotes: input.doseNotes ?? existing?.doseNotes ?? null,
        origin: "WEB_PORTAL",
        verificationSource: "WEB_SELF_REPORTED",
        suppressNotificationReplay: true,
        syncRevision: rev,
        clientUpdatedAt: now,
        deletedAt: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [schema.scheduleEntries.accountId, schema.scheduleEntries.entryId],
        set: {
          status: input.status,
          takenAtUtc,
          takenAtLocal,
          skipReason: input.status === "SKIPPED" ? (input.skipReason ?? null) : null,
          dosage: input.dosage ?? existing?.dosage ?? med.dosage,
          doseNotes: input.doseNotes !== undefined ? input.doseNotes : (existing?.doseNotes ?? null),
          origin: "WEB_PORTAL",
          verificationSource: "WEB_SELF_REPORTED",
          suppressNotificationReplay: true,
          syncRevision: rev,
          clientUpdatedAt: now,
          deletedAt: null,
          updatedAt: now,
        },
      })
      .returning();

    if (wasTaken && !willBeTaken) {
      await tx.delete(schema.dosePhotoThumbnails).where(and(
        eq(schema.dosePhotoThumbnails.accountId, accountId),
        eq(schema.dosePhotoThumbnails.entryId, input.entryId),
        isNotNull(schema.dosePhotoThumbnails.jpegBase64),
      ));
    }
    return saved!;
  });
}

// ---------------------------------------------------------------------------
// Analytics & Pharmacy Refill Order
// ---------------------------------------------------------------------------

export async function getAnalyticsSummary(
  accountId: string,
  input: { profileId: string; range: "7d" | "30d" | "90d" | "6m" | "12m" | "all"; todayIso?: string; asOfLocal?: string; missedAfterMinutes?: number },
) {
  const db = getDb();
  const now = new Date();
  const today =
    input.todayIso ?? formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const startDate = analyticsStartDate(today, input.range);

  const [entries, meds] = await Promise.all([
    db
      .select()
      .from(schema.scheduleEntries)
      .where(
        and(
          eq(schema.scheduleEntries.accountId, accountId),
          eq(schema.scheduleEntries.profileId, input.profileId),
          isNull(schema.scheduleEntries.deletedAt),
          gte(schema.scheduleEntries.scheduledLocalDateTime, `${startDate}T00:00`),
          lt(schema.scheduleEntries.scheduledLocalDateTime, addDaysToIsoDate(today, 1)),
        ),
      ),
    db
      .select()
      .from(schema.medicines)
      .where(
        and(
          eq(schema.medicines.accountId, accountId),
          eq(schema.medicines.profileId, input.profileId),
          isNull(schema.medicines.deletedAt),
        ),
      ),
  ]);

  const medMap = new Map(meds.map((m) => [m.medicineId, m]));

  let takenOnTime = 0;
  let takenLate = 0;
  let missed = 0;
  let skipped = 0;
  let pending = 0;
  let overdue = 0;

  const byDay = new Map<
    string,
    { date: string; takenOnTime: number; takenLate: number; missed: number; skipped: number; overdue: number; adherencePct: number }
  >();

  const perMed = new Map<
    string,
    { medicineId: string; medicationName: string; pillColor: string; taken: number; missed: number; skipped: number; total: number }
  >();

  for (const e of entries) {
    if (input.asOfLocal && e.entryId.startsWith("PRN_")) continue;
    const overdueMinutes = input.asOfLocal && e.status === "PENDING"
      ? (Date.parse(input.asOfLocal + "Z") - Date.parse(e.scheduledLocalDateTime + "Z")) / 60_000 : 0;
    const outcome = overdueMinutes > 0 && overdueMinutes >= (input.missedAfterMinutes ?? 360)
      ? "MISSED" : e.status;
    const dayKey = e.scheduledLocalDateTime.slice(0, 10);
    const dayRow = byDay.get(dayKey) ?? {
      date: dayKey,
      takenOnTime: 0,
      takenLate: 0,
      missed: 0,
      skipped: 0,
      overdue: 0,
      adherencePct: 0,
    };

    const medInfo = medMap.get(e.medicineId);
    const medStat = perMed.get(e.medicineId) ?? {
      medicineId: e.medicineId,
      medicationName: medInfo?.medicationName ?? "Medication",
      pillColor: medInfo?.pillColor ?? "#6339B5",
      taken: 0,
      missed: 0,
      skipped: 0,
      total: 0,
    };

    switch (outcome) {
      case "TAKEN_ON_TIME":
        takenOnTime++;
        dayRow.takenOnTime++;
        medStat.taken++;
        medStat.total++;
        break;
      case "TAKEN_LATE":
        takenLate++;
        dayRow.takenLate++;
        medStat.taken++;
        medStat.total++;
        break;
      case "MISSED":
        missed++;
        dayRow.missed++;
        medStat.missed++;
        medStat.total++;
        break;
      case "SKIPPED":
        skipped++;
        dayRow.skipped++;
        medStat.skipped++;
        break;
      default:
        pending++;
        if (overdueMinutes > 0) {
          overdue++;
          dayRow.overdue++;
          medStat.total++;
        }
        break;
    }

    byDay.set(dayKey, dayRow);
    perMed.set(e.medicineId, medStat);
  }

  // Clinical dose skipping does not penalize adherence denominator (matching Android README & AnalyticsViewModel)
  const gradedTotal = takenOnTime + takenLate + missed + overdue;
  const adherenceRate =
    gradedTotal > 0 ? (input.asOfLocal ? Math.floor((takenOnTime + takenLate) * 100 / gradedTotal) : Math.round(((takenOnTime + takenLate) / gradedTotal) * 1000) / 10) : 0;

  const dailySeries = Array.from(byDay.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      const denom = d.takenOnTime + d.takenLate + d.missed + d.overdue;
      return {
        ...d,
        adherencePct: denom > 0 ? Math.round(((d.takenOnTime + d.takenLate) / denom) * 100) : 100,
      };
    });

  // Compute current streak of consecutive days with >=1 taken dose and 0 missed doses
  let currentStreak = 0;
  for (let i = dailySeries.length - 1; i >= 0; i--) {
    const day = dailySeries[i]!;
    if (day.missed > 0) break;
    if (day.takenOnTime + day.takenLate > 0) {
      currentStreak++;
    }
  }

  const perMedicine = Array.from(perMed.values())
    .map((m) => ({
      ...m,
      adherenceRate: m.total > 0 ? Math.round((m.taken / m.total) * 100) : 100,
    }))
    .sort((a, b) => a.adherenceRate - b.adherenceRate);

  return {
    range: input.range,
    adherenceRate,
    currentStreak,
    totals: {
      takenOnTime,
      takenLate,
      missed,
      skipped,
      pending,
      overdue,
      totalLogged: takenOnTime + takenLate + missed + skipped,
    },
    dailySeries,
    perMedicine,
  };
}

export async function computePharmacyOrder(
  accountId: string,
  input: { profileId?: string; supplyDays: number; lowStockOnly: boolean },
) {
  const db = getDb();
  const conditions = [
    eq(schema.medicines.accountId, accountId),
    eq(schema.medicines.isArchived, false),
    isNull(schema.medicines.deletedAt),
  ];
  if (input.profileId) {
    conditions.push(eq(schema.medicines.profileId, input.profileId));
  }

  const [meds, profiles] = await Promise.all([
    db
      .select()
      .from(schema.medicines)
      .where(and(...conditions))
      .orderBy(asc(schema.medicines.medicationName)),
    listProfiles(accountId),
  ]);

  const profileNames = new Map(profiles.map((p) => [p.profileId, p.fullName]));

  const items = meds
    .map((m) => {
      const like = toMedicineLike(m);
      const low = isLowStock(like);
      const requiredQuantity = calculateRefillQuantity(like, input.supplyDays);
      const current = m.currentStock ?? 0;
      const shortfall = Math.max(0, Math.ceil(requiredQuantity - current));
      return {
        medicineId: m.medicineId,
        profileId: m.profileId,
        profileName: profileNames.get(m.profileId) ?? "Profile",
        medicationName: m.medicationName,
        dosage: m.dosage,
        dosageUnit: m.dosageUnit as DosageUnit,
        pillShape: m.pillShape as PillShape,
        pillColor: m.pillColor,
        currentStock: m.currentStock,
        refillThreshold: m.refillThreshold,
        lowStock: low,
        requiredQuantity,
        recommendedOrderQuantity: shortfall > 0 ? shortfall : requiredQuantity,
      };
    })
    .filter((item) => (!input.lowStockOnly ? true : item.lowStock));

  return {
    supplyDays: input.supplyDays,
    items,
  };
}

export async function exportAccountData(accountId: string, profileId?: string) {
  const [profiles, meds, history] = await Promise.all([
    listProfiles(accountId),
    listMedicines(accountId, { profileId, includeArchived: true }),
    listDoseHistory(accountId, { profileId, limit: 200, offset: 0 }),
  ]);
  const selectedProfiles = profileId
    ? profiles.filter((p) => p.profileId === profileId)
    : profiles;

  return {
    exportedAt: new Date().toISOString(),
    format: "dozync-web-export-v1",
    profiles: selectedProfiles,
    medicines: meds,
    scheduleHistory: history,
  };
}

export async function getDbHealth() {
  const db = getDb();
  await db.execute(sql`SELECT 1`);
  return true;
}
