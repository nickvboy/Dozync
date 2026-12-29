import { z } from "zod";
import {
  ALARM_SOUNDS,
  DOSAGE_UNITS,
  FREQUENCY_PATTERNS,
  GENDERS,
  LANGUAGES,
  MEDICATION_STATUSES,
  PILL_SHAPES,
  REMINDER_TYPES,
  SYNC_ORIGINS,
  THEME_PREFERENCES,
  TIME_FORMATS,
  VERIFICATION_SOURCES,
} from "./constants";

const timeSlotRegex = /^([01]?\d|2[0-3]):[0-5]\d$/;
const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const localDateTimeRegex = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const hexColorRegex = /^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;

export const frequencySchema = z.object({
  pattern: z.enum(FREQUENCY_PATTERNS),
  daysPerWeek: z.number().int().min(1).max(7).nullable().optional(),
  daysPerMonth: z.number().int().min(1).max(31).nullable().optional(),
  selectedDaysOfWeek: z.array(z.number().int().min(1).max(7)).nullable().optional(),
  selectedDaysOfMonth: z.array(z.number().int().min(1).max(31)).nullable().optional(),
  intervalHours: z.number().int().min(1).max(24).nullable().optional(),
  intervalDays: z.number().int().min(1).max(365).nullable().optional(),
  intervalWeeks: z.number().int().min(1).max(52).nullable().optional(),
  isRollingInterval: z.boolean().default(false),
  cycleActiveDays: z.number().int().min(1).max(365).nullable().optional(),
  cycleRestDays: z.number().int().min(0).max(365).nullable().optional(),
  asNeededIntervalHours: z.number().int().min(1).max(168).nullable().optional(),
  asNeededNotifyEligible: z.boolean().default(true),
});

export type FrequencyConfig = z.infer<typeof frequencySchema>;

export const profilePreferencesSchema = z.object({
  theme: z.enum(THEME_PREFERENCES).default("SYSTEM"),
  timeFormat: z.enum(TIME_FORMATS).default("SYSTEM"),
  language: z.enum(LANGUAGES).default("SYSTEM"),
  considerLateAfter: z.number().int().min(1).max(1440).default(180),
  considerMissedAfter: z.number().int().min(1).max(2880).default(360),
  snoozeDuration: z.number().int().min(1).max(120).default(10),
  naggingRemindersEnabled: z.boolean().default(false),
  naggingIntervalMinutes: z.number().int().min(1).max(60).default(5),
  naggingMaxRepeats: z.number().int().min(0).max(20).default(3),
  alarmSound: z.enum(ALARM_SOUNDS).default("SYSTEM_DEFAULT"),
  alarmDurationSeconds: z.number().int().min(-1).max(600).default(0),
  allowDoseSkipping: z.boolean().default(false),
  allowCustomDoseTime: z.boolean().default(false),
  hideAddMedicineNavButton: z.boolean().default(false),
  allowDoseUndo: z.boolean().default(false),
  allowDoseNotes: z.boolean().default(false),
  promptDoseNotes: z.boolean().default(false),
  slideActionsEnabled: z.boolean().default(true),
  timelineModeEnabled: z.boolean().default(false),
  thickerCalendarDayHighlight: z.boolean().default(false),
  intakeSafeguardEnabled: z.boolean().default(false),
  intakeCountdownSeconds: z.number().int().min(30).max(600).default(120),
  lockscreenDetailsEnabled: z.boolean().default(true),
  customSnoozePopupEnabled: z.boolean().default(false),
  reminderType: z.enum(REMINDER_TYPES).default("ALARM"),
  slotRollupEnabled: z.boolean().default(false),
});

export type ProfilePreferences = z.infer<typeof profilePreferencesSchema>;

export const profileCreateSchema = z
  .object({
    profileId: z.string().min(1).max(128).optional(),
    fullName: z.string().trim().min(1, "Name is required").max(120),
    age: z.number().int().min(0).max(130),
    gender: z.enum(GENDERS).default("DO_NOT_SPECIFY"),
    contactNumber: z.string().trim().max(40).nullable().optional(),
    isCurrentUser: z.boolean().default(false),
    allergies: z.string().trim().max(1000).nullable().optional(),
    medicalConditions: z.string().trim().max(1000).nullable().optional(),
  })
  .merge(profilePreferencesSchema.partial());

export const profileUpdateSchema = profileCreateSchema.partial().extend({
  profileId: z.string().min(1).max(128),
});

export const medicineCreateSchema = z.object({
  medicineId: z.string().min(1).max(128).optional(),
  profileId: z.string().min(1).max(128),
  medicationName: z.string().trim().min(1, "Medication name is required").max(160),
  dosage: z.number().positive("Dosage must be greater than 0").max(100000),
  dosageUnit: z.enum(DOSAGE_UNITS),
  timesPerDay: z.number().int().min(0).max(24).default(1),
  frequency: frequencySchema,
  scheduledTimes: z.array(z.string().regex(timeSlotRegex, "Use HH:mm format")).max(24).default([]),
  currentStock: z.number().min(0).max(1000000).nullable().optional(),
  refillThreshold: z.number().min(0).max(1000000).nullable().optional(),
  autoDeductOnTake: z.boolean().default(true),
  notes: z.string().trim().max(1000).nullable().optional(),
  pillShape: z.enum(PILL_SHAPES).default("ROUND"),
  pillColor: z.string().regex(hexColorRegex, "Must be a valid hex color").default("#6339B5"),
  startDate: z.string().regex(isoDateRegex).nullable().optional(),
  endDate: z.string().regex(isoDateRegex).nullable().optional(),
  durationDays: z.number().int().min(1).max(3650).nullable().optional(),
  isArchived: z.boolean().default(false),
  customDosages: z.record(z.string().regex(timeSlotRegex), z.number().positive()).nullable().optional(),
  reminderType: z.enum(REMINDER_TYPES).nullable().optional(),
  sortOrder: z.number().int().min(0).max(100000).default(0),
});

export const medicineUpdateSchema = medicineCreateSchema.partial().extend({
  medicineId: z.string().min(1).max(128),
});

export const scheduleEntryActionSchema = z.object({
  entryId: z.string().min(1).max(200),
  profileId: z.string().min(1).max(128),
  medicineId: z.string().min(1).max(128),
  scheduledLocalDateTime: z.string().regex(localDateTimeRegex),
  timezoneId: z.string().min(1).max(100).default("UTC"),
  status: z.enum(MEDICATION_STATUSES),
  takenAtUtc: z.string().datetime().nullable().optional(),
  takenAtLocal: z.string().regex(localDateTimeRegex).nullable().optional(),
  skipReason: z.string().trim().max(300).nullable().optional(),
  dosage: z.number().positive().nullable().optional(),
  doseNotes: z.string().trim().max(1000).nullable().optional(),
  isUndo: z.boolean().optional(),
});

export const consentScopesSchema = z.object({
  syncMedicationAndSchedule: z.boolean().default(true),
  syncClinicalProfileNotes: z.boolean().default(false),
  syncVerificationBadges: z.boolean().default(false),
  syncContactDetails: z.boolean().default(false),
});

export type ConsentScopes = z.infer<typeof consentScopesSchema>;

export const syncMutationSchema = z.discriminatedUnion("entityType", [
  z.object({
    idempotencyKey: z.string().min(8).max(128),
    entityType: z.literal("PROFILE"),
    entityId: z.string().min(1).max(128),
    operation: z.enum(["UPSERT", "DELETE"]),
    clientUpdatedAt: z.string().datetime(),
    baseRevision: z.number().int().min(0).optional(),
    payload: profileCreateSchema.optional(),
  }),
  z.object({
    idempotencyKey: z.string().min(8).max(128),
    entityType: z.literal("MEDICINE"),
    entityId: z.string().min(1).max(128),
    operation: z.enum(["UPSERT", "DELETE"]),
    clientUpdatedAt: z.string().datetime(),
    baseRevision: z.number().int().min(0).optional(),
    payload: medicineCreateSchema.optional(),
  }),
  z.object({
    idempotencyKey: z.string().min(8).max(128),
    entityType: z.literal("SCHEDULE_ENTRY"),
    entityId: z.string().min(1).max(200),
    operation: z.enum(["UPSERT", "DELETE"]),
    clientUpdatedAt: z.string().datetime(),
    baseRevision: z.number().int().min(0).optional(),
    payload: scheduleEntryActionSchema
      .extend({
        origin: z.enum(SYNC_ORIGINS).optional(),
        verificationSource: z.enum(VERIFICATION_SOURCES).optional(),
      })
      .optional(),
  }),
]);

export type SyncMutation = z.infer<typeof syncMutationSchema>;

export const syncRequestSchema = z.object({
  deviceId: z.string().min(1).max(128),
  sinceCursor: z.number().int().min(0).default(0),
  isFirstSync: z.boolean().default(false),
  timezoneId: z.string().min(1).max(100).default("UTC"),
  mutations: z.array(syncMutationSchema).max(500).default([]),
});

export const registerSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255).toLowerCase(),
  password: z
    .string()
    .min(10, "Password must be at least 10 characters")
    .max(128),
  displayName: z.string().trim().min(1, "Display name is required").max(120),
  deviceName: z.string().trim().min(1).max(120).optional(),
  platform: z.enum(["WEB", "ANDROID"]).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(255).toLowerCase(),
  password: z.string().min(1).max(128),
  deviceName: z.string().trim().min(1).max(120).optional(),
  platform: z.enum(["WEB", "ANDROID"]).optional(),
});
