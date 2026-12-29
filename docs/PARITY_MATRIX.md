# Dozync Android-to-Web Parity Matrix

Baseline audited: `dozync` branch at commit `37818e7` (`patient/android`).

This matrix maps every real Android screen, data entity, setting, and Dozync-specific workflow to its Web Portal equivalent, explicitly documenting where browser capabilities differ. Unsupported native hardware/OS capabilities are **never faked** in the browser.

---

## 1. Navigation & Screen Parity

| Android Screen / Route | Web Portal Route | Status | Notes & Behavioral Differences |
| :--- | :--- | :--- | :--- |
| `HomeScreen` (`home`) — Today's doses, time-slot grouping, Timeline View, PRN section, quick Take / Mark Late / Skip / Undo / Notes | `/dashboard` | **Full Parity (Core)** | Supports Card View and Timeline View (`timelineModeEnabled`), collapsible slots (`slotRollupEnabled`), PRN quick-log section, stock badges, clinical skip reasons, dose notes, custom dose time, and undo confirmation. Web actions are tagged `WEB_SELF_REPORTED` and never impersonate local Android photo/location verification. |
| `ScheduleScreen` (`schedule`) — Week strip & Month calendar with adherence dots, day dose list & actions | `/schedule` | **Full Parity** | Interactive Week Strip and Month Calendar views with color-coded adherence indicators (Taken, Late, Missed, Skipped, Pending), Strong Borders highlight mode, URL-persisted `?date=YYYY-MM-DD&view=week\|month`, and full dose history table (TanStack Table) with filtering, search, sorting, pagination, and CSV/JSON export. |
| `MedicinesScreen` (`medicines`) — Active & Discontinued medications, search, sort (A–Z / Time / Custom), quick refill | `/medicines` | **Full Parity** | Searchable TanStack Table + Card toggle across Active and Discontinued/Archived medications, A–Z / Time / Custom ordering, bulk archive/restore, stock & low-stock badges, Quick Refill modal, and PillVisual SVG matching all 10 Android pill shapes and 10 preset colors. |
| `AddMedScreen` (`add_med`) & `EditMedScreen` (`edit_med/{id}`) — Multi-section medication form | `/medicines/new`, `/medicines/[id]/edit` | **Full Parity** | React Hook Form + Zod validation covering identification, pill shape & color, dosage & all 12 units (`MG`..`SCOOP`), all 8 frequency patterns (`DAILY`, `WEEKLY`, `MONTHLY`, `EVERY_X_HOURS`, `EVERY_X_DAYS`, `CUSTOM`, `AS_NEEDED`, `CYCLICAL`), rolling intervals, custom per-time dosages (`HH:mm`), stock & refill threshold, auto-deduct, course start/end dates, notes, and reminder style preference. |
| `AnalyticsScreen` (`analytics`) — 7d/30d/90d/All adherence score, streaks, daily trend, outcome breakdown, per-medicine breakdown | `/analytics` | **Full Parity** | Recharts adherence trend & outcome distribution charts using centralized CSS theme tokens (light & dark), range selector (`7d`, `30d`, `90d`, `all`), streak calculations, per-medication adherence table, and printable doctor summary view. |
| `PharmacyOrderScreen` (`pharmacy_order`) — Refill order calculator (15/30/60/90/custom days) | `/pharmacy` | **Full Parity** | Implements exact Android `Medicine.calculateRefillQuantity(supplyDays)` algorithm (including fractional countable units, chemical strength clamping, drop bottle estimation, cyclical & rolling calculations) with copyable/downloadable pharmacist order list. |
| `MenuScreen` (`menu`), `ManageProfileScreen`, `SwitchProfileScreen`, `NewUserScreen` | `/profiles`, Sidebar Profile Switcher | **Full Parity** | Multi-family profile switcher in app shell, full profile create/edit/delete (with 5-second/typed confirmation safeguard for destructive deletion), allergies & medical conditions display. Local contact phone numbers stay local-only unless explicitly opted into sync scope. |
| `PreferencesScreen` (`preferences`) — Appearance, Dose Tracking, General, Notifications/Alarms, SMS | `/settings` | **Partial / Honest Parity** | Full web support for Appearance (Light/Dark/System, Strong Borders, Timeline Mode, Slot Rollup, Hide Add Nav), Dose Tracking (`considerLateAfter`, `considerMissedAfter`, `allowDoseSkipping`, `allowCustomDoseTime`, `allowDoseUndo`, `allowDoseNotes`, `promptDoseNotes`), and General (`timeFormat`, `language` preference synced). Native Android alarm/sound/SMS/location/photo settings are clearly displayed in a **Device-Only Settings** panel explaining they are configured and enforced exclusively on the Android device. |
| `CloudSetupScreen` (`cloud_setup`) | `/sync` + Android `CloudSetupScreen` | **Implemented (Opt-In Sync)** | Manages Dozync account sync, linked devices, device token generation/revocation, sync status, privacy/consent scopes (photos, precise locations, contacts off by default), and conflict audit log. |
| `BackupRestoreScreen` (`backup_restore`) | `/settings` (Data Export / Import) | **Partial** | Web supports JSON & CSV schedule/medication exports for the authenticated account. Encrypted `.dosezy` ZIP device archives remain an Android local-storage workflow. |
| `EmergencyScreen` (`emergency`) | `/emergency` | **Informational / Privacy-Safe** | Displays synced profile allergies & medical conditions cleanly. National emergency 1-tap `tel:` dialing and local carrier SIM auto-detection are mobile-native; emergency contacts & SMS recipients stay **local-only on Android by default** and are only shown on web if the user explicitly enables the `contacts` sync scope. |
| `CaregiverSharingScreen` (`caregiver_sharing`) | Roadmap (Post-Vertical Slice) | **Documented / Scoped** | Base schema and API contracts preserve room for future explicit patient-to-caregiver pairing without weakening single-account ownership isolation today. |
| `HelpSupportScreen`, `FaqScreen`, `AboutScreen` | `/help` | **Lightweight Parity** | Explains offline-first guarantee, sync privacy model, browser vs. Android capability boundaries, and links to project documentation. |
| `SplashActivity`, `LoadingScreen`, `DebugScreen` | Next.js App Router `loading.tsx` skeletons & error boundaries | **Web-Native Equivalent** | Consistent loading skeletons, empty states, error boundaries, and Sonner toasts across every route. |

---

## 2. Android-Only Capabilities (Explicit Non-Faked Boundaries)

| Capability | Android Implementation | Web Portal Behavior | Sync & Privacy Rule |
| :--- | :--- | :--- | :--- |
| **Full-Screen Alarms & DND Bypass** | `AlarmActivity`, `AlarmScheduler`, `AlarmAudioPlayer`, `SCHEDULE_EXACT_ALARM`, `USE_FULL_SCREEN_INTENT`, `SYSTEM_ALERT_WINDOW`, nagging repeats, custom WAV/ringtone playback, volume-key silence | **Not supported in browser.** Browsers cannot wake a sleeping device, bypass Do Not Disturb, or schedule OS-exact alarms reliably. | Android remains the sole alarm scheduler. Synced dose history carries `suppressNotificationReplay: true` and NEVER replays past alarms. |
| **Inline Alarm Snoozes & ADHD Intake Safeguard** | `SnoozeChooserActivity`, `IntakeSafeguardManager` countdown timer, slide-to-confirm gestures | **Android-only runtime behavior.** Web shows user preference values for visibility/sync only, clearly labeled "Android device only". | Snoozes are transient local alarm state and are not replayed across devices. |
| **Geofencing & Location Verification** | `LocationSnoozes`, `LocationSnoozeActivity`, `LocationTakeGateDialog`, `PhotonAddressSearch`, `ACCESS_FINE_LOCATION` / `ACCESS_BACKGROUND_LOCATION` | **Not faked in browser.** Web does not claim geofenced location verification when marking a dose taken. | Saved places and precise GPS coordinates stay **local on Android by default** (`syncLocationMetadata = false`). Doses logged on web are permanently tagged `WEB_SELF_REPORTED`. |
| **Photo Confirmation Gate** | `PhotoConfirmation`, `ConfirmationCameraActivity`, `noBackupFilesDir/take-confirmation-photos` | **Not faked in browser.** Web shows whether a synced dose had local photo verification metadata (boolean/enum badge only if user opted in) without uploading photo binaries. | Confirmation photo files stay **100% local on Android by default** (`syncPhotoVerificationFlag = false`; raw photos are never uploaded). |
| **Carrier SMS Caregiver Alerts** | `SmsNotificationManager`, `SmsContactStore`, `SmsSentStatusReceiver`, `SEND_SMS` | **Not supported in browser.** Web cannot send carrier SMS from the user's SIM. | Syncing a taken/missed dose from web or reconciling history **must never trigger carrier SMS replay**. Contact phone numbers stay local-only by default. |
| **Android Home Screen Widget & Lock Screen Privacy** | `DosezyAppWidgetProvider`, `DosezyWidgetService`, `lockscreenDetailsEnabled` | **Android OS-only.** Web protects data via authenticated HTTP-only sessions and never exposes health data on unauthenticated routes. | Preference flag synced as metadata only. |

---

## 3. Data Entity Mapping (Android Room v23/v24 ↔ PostgreSQL)

| Android Room Entity | PostgreSQL Table | Key Fidelity Notes |
| :--- | :--- | :--- |
| *(New — Cloud Auth Account)* | `accounts` | Owns all synced profiles, medicines, schedule entries, devices, and sync state. Strict `account_id` scoping on every query and mutation. |
| `User` (`users` table) | `patient_profiles` | Preserves `profileId` (= Android `userId` UUID), `fullName`, `age`, `gender`, preferences (`theme`, `timeFormat`, `language`, `considerLateAfter`, `considerMissedAfter`, `snoozeDuration`, nagging/alarm/UI toggles, `reminderType`, `slotRollupEnabled`), `allergies`, `medicalConditions`. Sensitive `contactNumber` is omitted/redacted from sync unless explicit `includeContactDetails` consent scope is enabled. |
| `Medicine` (`medicines` table) | `medicines` | Preserves `medicineId` (stable UUID), `profileId`, `medicationName`, `dosage`, `dosageUnit` (all 12), `timesPerDay`, `frequency` (JSONB validated by Zod for all 8 patterns + rolling/cyclical/PRN fields), `scheduledTimes` (`HH:mm[]`), `currentStock`, `refillThreshold`, `autoDeductOnTake`, `notes`, `pillShape` (all 10), `pillColor`, `startDate`, `endDate`, `durationDays`, `isArchived`, `customDosages`, `reminderType`, `sortOrder`. Local `imageUri` file paths are not uploaded. |
| `ScheduleEntry` (`schedule_entries` table) | `schedule_entries` | Preserves `entryId` (deterministic/stable ID), `profileId`, `medicineId`, `scheduledLocalDateTime` (`YYYY-MM-DDTHH:mm` wall-clock), `timezoneId` (IANA tz), `status` (`PENDING`, `TAKEN_ON_TIME`, `TAKEN_LATE`, `MISSED`, `SKIPPED`), `takenAtUtc`, `takenAtLocal`, `skipReason`, `dosage`, `doseNotes`, `origin` (`ANDROID_LOCAL` \| `WEB_PORTAL`), `verificationSource` (`LOCAL_DEVICE_UNVERIFIED` \| `LOCAL_PHOTO_VERIFIED` \| `LOCAL_LOCATION_VERIFIED` \| `LOCAL_PHOTO_AND_LOCATION` \| `WEB_SELF_REPORTED`). |
| *(Android Room v24)* `SyncOutboxEntity` | `sync_operations` | Server stores processed `idempotencyKey` per account for idempotent replay safety; Android stores durable pending mutations in Room `sync_outbox` until acknowledged. |
| *(Android Room v24)* `SyncStateEntity` | `sync_devices`, `sync_conflicts`, `sync_consent_scopes` | Tracks per-device bearer token hashes, sync cursor (`lastSyncRevision`), explicit sync states (`OFFLINE_ONLY`, `IDLE`, `SYNCING`, `SYNCED`, `ERROR`, `CONFLICT_REVIEW`), consent scopes, and resolved conflict audit logs. |

---

## 4. Visual Design Token Mapping (Inherited from Android `Color.kt` & `Theme.kt`)

| Role | Android Light (`Color.kt`) | Android Dark (`Color.kt`) | Web CSS Variable |
| :--- | :--- | :--- | :--- |
| Brand Primary | `#6339B5` (`BrandPrimaryLight`) | `#C6ABFF` (`BrandPrimaryDark`) | `--primary` |
| On Primary | `#FFFFFF` | `#251143` | `--primary-foreground` |
| Primary Container | `#ECE3FF` (`BrandPrimaryTintLight`) | `#32234D` (`BrandPrimaryTintDark`) | `--primary-container` |
| On Primary Container | `#251143` | `#EBE0FF` | `--primary-container-foreground` |
| App Background | `#F8F9FA` | `#121212` | `--background` |
| Surface / Card | `#FFFFFF` | `#1E1E1E` | `--card` / `--surface` |
| Surface Variant | `#F1F5F9` | `#2C2C2C` | `--muted` / `--surface-variant` |
| Foreground Text | `#0F172A` / `#000000` | `#E0E0E0` | `--foreground` |
| Secondary Text | `#64748B` | `#B0B0B0` | `--muted-foreground` |
| Clinical Note Amber | `#9A4A00` (`NoteAmberLight`) | `#FBBF24` (`NoteAmberDark`) | `--note-amber` |
| Taken / Stock OK | `#10B981` (bg `#D1FAE5`, fg `#065F46`) | `#10B981` (bg `#0F2D14`, fg `#A7F3D0`) | `--status-taken` / `--success` |
| Late / Warning | `#F97316` | `#F97316` | `--status-late` / `--warning` |
| Missed / Refill Low / Error | `#EF4444` (bg `#FEE2E2`, fg `#B91C1C`) | `#CF6679` (bg `#3F1313`, fg `#FCA5A5`) | `--status-missed` / `--destructive` |
| Skipped | `#64748B` | `#94A3B8` | `--status-skipped` |
| Strong Borders (`LocalStrongBorders`) | `1.5px solid outline @ 60%` | `1.5px solid outline @ 60%` | `[data-strong-borders="true"]` |


## Account onboarding

Profiles, medicines, schedules, and dose history are shared for explicitly linked patient
profiles. Android reminders, snoozes, location verification, photos, and caregiver SMS remain
device-only. Web actions are self-reported. This Android client sends no photo or location
verification badges, photographs, precise coordinates, or structured contact details. Android
local-only use needs no portal account. Android sync is available on API 26 and later. A different
portal account uses a separate Android user or installation.
