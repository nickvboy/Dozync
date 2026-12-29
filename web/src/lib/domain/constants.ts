export const DOSAGE_UNITS = [
  "MG",
  "MCG",
  "ML",
  "DROP",
  "TABLET",
  "CAPSULE",
  "MEQ",
  "PUFF",
  "AMPULE",
  "SPRAY",
  "SACHET",
  "SCOOP",
] as const;
export type DosageUnit = (typeof DOSAGE_UNITS)[number];

export const PILL_SHAPES = [
  "ROUND",
  "CAPSULE",
  "OVAL",
  "LIQUID",
  "INHALER",
  "INJECTION",
  "DROPS",
  "PATCH",
  "SPRAY",
  "SACHET",
] as const;
export type PillShape = (typeof PILL_SHAPES)[number];

export const FREQUENCY_PATTERNS = [
  "DAILY",
  "WEEKLY",
  "MONTHLY",
  "EVERY_X_HOURS",
  "EVERY_X_DAYS",
  "CUSTOM",
  "AS_NEEDED",
  "CYCLICAL",
] as const;
export type FrequencyPattern = (typeof FREQUENCY_PATTERNS)[number];

export const MEDICATION_STATUSES = [
  "PENDING",
  "TAKEN_ON_TIME",
  "TAKEN_LATE",
  "MISSED",
  "SKIPPED",
] as const;
export type MedicationStatus = (typeof MEDICATION_STATUSES)[number];

export const GENDERS = ["MALE", "FEMALE", "DO_NOT_SPECIFY"] as const;
export type Gender = (typeof GENDERS)[number];

export const THEME_PREFERENCES = ["LIGHT", "DARK", "SYSTEM"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const TIME_FORMATS = ["SYSTEM", "HOUR_12", "HOUR_24"] as const;
export type TimeFormat = (typeof TIME_FORMATS)[number];

export const LANGUAGES = [
  "SYSTEM",
  "ENGLISH",
  "SPANISH",
  "HINDI",
  "CHINESE",
  "PORTUGUESE",
  "ARABIC",
  "FRENCH",
  "GERMAN",
  "JAPANESE",
  "RUSSIAN",
  "ITALIAN",
  "BENGALI",
] as const;
export type Language = (typeof LANGUAGES)[number];

export const REMINDER_TYPES = ["ALARM", "NOTIFICATION"] as const;
export type ReminderType = (typeof REMINDER_TYPES)[number];

export const ALARM_SOUNDS = [
  "SYSTEM_DEFAULT",
  "GENTLE_CHIME",
  "MEDICAL_MARIMBA",
  "BRISK_PULSE",
  "CALM_BELL",
  "CUSTOM",
] as const;
export type AlarmSound = (typeof ALARM_SOUNDS)[number];

export const SYNC_ORIGINS = ["ANDROID_LOCAL", "WEB_PORTAL"] as const;
export type SyncOrigin = (typeof SYNC_ORIGINS)[number];

export const VERIFICATION_SOURCES = [
  "LOCAL_DEVICE_UNVERIFIED",
  "LOCAL_PHOTO_VERIFIED",
  "LOCAL_LOCATION_VERIFIED",
  "LOCAL_PHOTO_AND_LOCATION",
  "WEB_SELF_REPORTED",
] as const;
export type VerificationSource = (typeof VERIFICATION_SOURCES)[number];

/** Exact preset pill palette from Android PillVisual.kt */
export const PRESET_PILL_COLORS = [
  { hex: "#6339B5", label: "Dozync Purple" },
  { hex: "#1193D4", label: "Sky Blue" },
  { hex: "#10B981", label: "Emerald" },
  { hex: "#EF4444", label: "Red" },
  { hex: "#F59E0B", label: "Amber" },
  { hex: "#8B5CF6", label: "Violet" },
  { hex: "#EC4899", label: "Pink" },
  { hex: "#06B6D4", label: "Cyan" },
  { hex: "#64748B", label: "Slate" },
  { hex: "#F97316", label: "Orange" },
  { hex: "#14B8A6", label: "Teal" },
] as const;

export const CLINICAL_SKIP_REASONS = [
  "Doctor advised pause",
  "Adverse reaction / side effects",
  "Fasting for lab test or procedure",
  "Temporary illness",
  "Ran out of medicine",
  "Other clinical reason",
] as const;

export const DOSE_NOTE_SUGGESTIONS = [
  "Taken with food",
  "Taken on empty stomach",
  "Taken with full glass of water",
  "Mild nausea noted",
  "Felt fine",
] as const;

export const LATE_AFTER_OPTIONS = [15, 30, 45, 60, 90, 120, 180, 240] as const;
export const MISSED_AFTER_OPTIONS = [30, 45, 60, 90, 120, 180, 240, 360, 480, 720] as const;
export const SNOOZE_DURATION_OPTIONS = [5, 10, 15, 20, 30] as const;

export const DOSAGE_UNIT_LABELS: Record<DosageUnit, { singular: string; plural: string }> = {
  MG: { singular: "mg", plural: "mg" },
  MCG: { singular: "mcg", plural: "mcg" },
  ML: { singular: "mL", plural: "mL" },
  DROP: { singular: "drop", plural: "drops" },
  TABLET: { singular: "tablet", plural: "tablets" },
  CAPSULE: { singular: "capsule", plural: "capsules" },
  MEQ: { singular: "mEq", plural: "mEq" },
  PUFF: { singular: "puff", plural: "puffs" },
  AMPULE: { singular: "ampule", plural: "ampules" },
  SPRAY: { singular: "spray", plural: "sprays" },
  SACHET: { singular: "sachet", plural: "sachets" },
  SCOOP: { singular: "scoop", plural: "scoops" },
};

export const PILL_SHAPE_LABELS: Record<PillShape, string> = {
  ROUND: "Round Tablet",
  CAPSULE: "Capsule",
  OVAL: "Oval Caplet",
  LIQUID: "Liquid",
  INHALER: "Inhaler",
  INJECTION: "Injection",
  DROPS: "Drops",
  PATCH: "Patch",
  SPRAY: "Spray",
  SACHET: "Sachet",
};

export const FREQUENCY_PATTERN_LABELS: Record<FrequencyPattern, string> = {
  DAILY: "Daily",
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
  EVERY_X_HOURS: "Every X Hours",
  EVERY_X_DAYS: "Every X Days",
  CUSTOM: "Custom (Every X Weeks)",
  AS_NEEDED: "As Needed (PRN)",
  CYCLICAL: "Cyclical (On / Off)",
};

export const VERIFICATION_SOURCE_LABELS: Record<VerificationSource, string> = {
  LOCAL_DEVICE_UNVERIFIED: "Logged on Android",
  LOCAL_PHOTO_VERIFIED: "Android Photo Verified",
  LOCAL_LOCATION_VERIFIED: "Android Location Verified",
  LOCAL_PHOTO_AND_LOCATION: "Android Photo + Location Verified",
  WEB_SELF_REPORTED: "Web Self-Reported",
};
