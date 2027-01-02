import {
  boolean,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { FrequencyConfig } from "@/lib/domain/schemas";

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull(),
    role: text("role").notNull().default("PATIENT"),
    syncRevision: integer("sync_revision").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("accounts_email_idx").on(table.email)],
);

export const syncConsentScopes = pgTable("sync_consent_scopes", {
  accountId: uuid("account_id")
    .primaryKey()
    .references(() => accounts.id, { onDelete: "cascade" }),
  syncMedicationAndSchedule: boolean("sync_medication_and_schedule").notNull().default(true),
  syncClinicalProfileNotes: boolean("sync_clinical_profile_notes").notNull().default(false),
  syncVerificationBadges: boolean("sync_verification_badges").notNull().default(false),
  syncContactDetails: boolean("sync_contact_details").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const syncDevices = pgTable(
  "sync_devices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    deviceId: text("device_id").notNull(),
    deviceName: text("device_name").notNull(),
    platform: text("platform").notNull().default("ANDROID"),
    tokenHash: text("token_hash").notNull(),
    lastCursor: integer("last_cursor").notNull().default(0),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    syncState: text("sync_state").notNull().default("IDLE"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sync_devices_token_hash_idx").on(table.tokenHash),
    uniqueIndex("sync_devices_account_device_idx").on(table.accountId, table.deviceId),
    index("sync_devices_account_idx").on(table.accountId),
  ],
);

export const patientProfiles = pgTable(
  "patient_profiles",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    profileId: text("profile_id").notNull(),
    fullName: text("full_name").notNull(),
    age: integer("age").notNull().default(30),
    gender: text("gender").notNull().default("DO_NOT_SPECIFY"),
    contactNumber: text("contact_number"),
    isCurrentUser: boolean("is_current_user").notNull().default(false),
    theme: text("theme").notNull().default("SYSTEM"),
    timeFormat: text("time_format").notNull().default("SYSTEM"),
    language: text("language").notNull().default("SYSTEM"),
    considerLateAfter: integer("consider_late_after").notNull().default(180),
    considerMissedAfter: integer("consider_missed_after").notNull().default(360),
    snoozeDuration: integer("snooze_duration").notNull().default(10),
    allergies: text("allergies"),
    medicalConditions: text("medical_conditions"),
    naggingRemindersEnabled: boolean("nagging_reminders_enabled").notNull().default(false),
    naggingIntervalMinutes: integer("nagging_interval_minutes").notNull().default(5),
    naggingMaxRepeats: integer("nagging_max_repeats").notNull().default(3),
    alarmSound: text("alarm_sound").notNull().default("SYSTEM_DEFAULT"),
    alarmDurationSeconds: integer("alarm_duration_seconds").notNull().default(0),
    allowDoseSkipping: boolean("allow_dose_skipping").notNull().default(false),
    allowCustomDoseTime: boolean("allow_custom_dose_time").notNull().default(false),
    hideAddMedicineNavButton: boolean("hide_add_medicine_nav_button").notNull().default(false),
    allowDoseUndo: boolean("allow_dose_undo").notNull().default(false),
    allowDoseNotes: boolean("allow_dose_notes").notNull().default(false),
    promptDoseNotes: boolean("prompt_dose_notes").notNull().default(false),
    slideActionsEnabled: boolean("slide_actions_enabled").notNull().default(true),
    timelineModeEnabled: boolean("timeline_mode_enabled").notNull().default(false),
    thickerCalendarDayHighlight: boolean("thicker_calendar_day_highlight").notNull().default(false),
    intakeSafeguardEnabled: boolean("intake_safeguard_enabled").notNull().default(false),
    intakeCountdownSeconds: integer("intake_countdown_seconds").notNull().default(120),
    lockscreenDetailsEnabled: boolean("lockscreen_details_enabled").notNull().default(true),
    customSnoozePopupEnabled: boolean("custom_snooze_popup_enabled").notNull().default(false),
    reminderType: text("reminder_type").notNull().default("ALARM"),
    slotRollupEnabled: boolean("slot_rollup_enabled").notNull().default(false),
    syncRevision: integer("sync_revision").notNull().default(1),
    clientUpdatedAt: timestamp("client_updated_at", { withTimezone: true }).defaultNow().notNull(),
    updatedByOrigin: text("updated_by_origin").notNull().default("WEB_PORTAL"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.profileId] }),
    index("patient_profiles_account_rev_idx").on(table.accountId, table.syncRevision),
  ],
);

export const medicines = pgTable(
  "medicines",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    medicineId: text("medicine_id").notNull(),
    profileId: text("profile_id").notNull(),
    medicationName: text("medication_name").notNull(),
    dosage: doublePrecision("dosage").notNull(),
    dosageUnit: text("dosage_unit").notNull(),
    timesPerDay: integer("times_per_day").notNull().default(1),
    frequency: jsonb("frequency").$type<FrequencyConfig>().notNull(),
    scheduledTimes: jsonb("scheduled_times").$type<string[]>().notNull().default([]),
    currentStock: doublePrecision("current_stock"),
    refillThreshold: doublePrecision("refill_threshold"),
    autoDeductOnTake: boolean("auto_deduct_on_take").notNull().default(true),
    notes: text("notes"),
    pillShape: text("pill_shape").notNull().default("ROUND"),
    pillColor: text("pill_color").notNull().default("#6339B5"),
    startDate: text("start_date"),
    endDate: text("end_date"),
    durationDays: integer("duration_days"),
    isArchived: boolean("is_archived").notNull().default(false),
    customDosages: jsonb("custom_dosages").$type<Record<string, number> | null>(),
    reminderType: text("reminder_type"),
    sortOrder: integer("sort_order").notNull().default(0),
    syncRevision: integer("sync_revision").notNull().default(1),
    clientUpdatedAt: timestamp("client_updated_at", { withTimezone: true }).defaultNow().notNull(),
    updatedByOrigin: text("updated_by_origin").notNull().default("WEB_PORTAL"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.medicineId] }),
    foreignKey({
      columns: [table.accountId, table.profileId],
      foreignColumns: [patientProfiles.accountId, patientProfiles.profileId],
      name: "medicines_profile_fk",
    }).onDelete("cascade"),
    index("medicines_account_profile_idx").on(table.accountId, table.profileId),
    index("medicines_account_rev_idx").on(table.accountId, table.syncRevision),
  ],
);

export const scheduleEntries = pgTable(
  "schedule_entries",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    entryId: text("entry_id").notNull(),
    profileId: text("profile_id").notNull(),
    medicineId: text("medicine_id").notNull(),
    scheduledLocalDateTime: text("scheduled_local_date_time").notNull(),
    timezoneId: text("timezone_id").notNull().default("UTC"),
    status: text("status").notNull().default("PENDING"),
    takenAtUtc: timestamp("taken_at_utc", { withTimezone: true }),
    takenAtLocal: text("taken_at_local"),
    skipReason: text("skip_reason"),
    dosage: doublePrecision("dosage"),
    doseNotes: text("dose_notes"),
    origin: text("origin").notNull().default("WEB_PORTAL"),
    verificationSource: text("verification_source").notNull().default("WEB_SELF_REPORTED"),
    suppressNotificationReplay: boolean("suppress_notification_replay").notNull().default(true),
    syncRevision: integer("sync_revision").notNull().default(1),
    clientUpdatedAt: timestamp("client_updated_at", { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.entryId] }),
    foreignKey({
      columns: [table.accountId, table.profileId],
      foreignColumns: [patientProfiles.accountId, patientProfiles.profileId],
      name: "schedule_entries_profile_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.accountId, table.medicineId],
      foreignColumns: [medicines.accountId, medicines.medicineId],
      name: "schedule_entries_medicine_fk",
    }).onDelete("cascade"),
    index("schedule_entries_profile_time_idx").on(
      table.accountId,
      table.profileId,
      table.scheduledLocalDateTime,
    ),
    index("schedule_entries_medicine_idx").on(table.accountId, table.medicineId),
    index("schedule_entries_account_rev_idx").on(table.accountId, table.syncRevision),
  ],
);

export const syncOperations = pgTable(
  "sync_operations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    deviceId: text("device_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    outcome: text("outcome").notNull(),
    serverRevision: integer("server_revision").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sync_operations_account_idem_idx").on(table.accountId, table.idempotencyKey),
  ],
);

export const syncConflicts = pgTable(
  "sync_conflicts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    winningOrigin: text("winning_origin").notNull(),
    losingOrigin: text("losing_origin").notNull(),
    resolution: text("resolution").notNull(),
    reason: text("reason").notNull(),
    winningTimestamp: timestamp("winning_timestamp", { withTimezone: true }).notNull(),
    losingTimestamp: timestamp("losing_timestamp", { withTimezone: true }).notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("sync_conflicts_account_created_idx").on(table.accountId, table.createdAt)],
);

export const analyticsShares = pgTable("analytics_shares", {
  id: uuid("id").defaultRandom().primaryKey(),
  accountId: uuid("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  profileId: text("profile_id").notNull(),
  timeZone: text("time_zone").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("analytics_shares_account_profile_idx").on(table.accountId, table.profileId),
  foreignKey({
    columns: [table.accountId, table.profileId],
    foreignColumns: [patientProfiles.accountId, patientProfiles.profileId],
    name: "analytics_shares_profile_fk",
  }).onDelete("cascade"),
]);

export const dosePhotoThumbnails = pgTable("dose_photo_thumbnails", {
  accountId: uuid("account_id").notNull(),
  entryId: text("entry_id").notNull(),
  // NULL is a permanent removal marker, preventing an old device from re-uploading.
  jpegBase64: text("jpeg_base64"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.accountId, table.entryId] }),
  foreignKey({
    columns: [table.accountId, table.entryId],
    foreignColumns: [scheduleEntries.accountId, scheduleEntries.entryId],
    name: "dose_photo_thumbnails_entry_fk",
  }).onDelete("cascade"),
]);
