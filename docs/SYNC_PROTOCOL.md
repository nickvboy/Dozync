# Dozync Mobile & Web Synchronization Protocol (v1)

## Core Guarantees

1. **Offline-First & Opt-In**: Android retains its local Room SQLite database as the immediate source of truth. Online sync is strictly opt-in (`OFFLINE_ONLY` by default). Enabling or disabling sync never blocks reminders, alarms, snoozes, or local dose logging.
2. **Versioned Contract**: All mobile sync endpoints are versioned under `/api/v1/*` and return `X-Dozync-Sync-Protocol: 1`.
3. **Stable IDs & Durable Outbox**:
   - Profiles (`profileId`), Medicines (`medicineId`), and Schedule Entries (`entryId`) use deterministic or UUID v4 client-generated stable identifiers.
   - Local mutations on Android are written atomically to Room alongside a durable `sync_outbox` record containing a unique `clientOperationId` (idempotency key), `entityType`, `entityId`, `operation` (`UPSERT` | `DELETE`), `payloadJson`, `clientUpdatedAt`, `retryCount`, and `lastError`.
4. **Idempotent Delivery**:
   - Every push mutation includes an `idempotencyKey` (`clientOperationId`).
   - The server records processed keys in `sync_operations` (unique on `(account_id, idempotency_key)`).
   - Retried or duplicated deliveries return `status: "DUPLICATE_IGNORED"` with the original `serverRevision` and do **not** create duplicate rows or double-deduct stock.
5. **Monotonic Cursor & Delta Pull**:
   - Each account maintains a monotonic `syncRevision` integer incremented atomically in PostgreSQL transactions on every accepted change (from either Android or the Web Portal).
   - `POST /api/v1/sync` (or `POST /api/v1/sync/push` + `GET /api/v1/sync/pull?cursor=<n>`) returns only changes with `syncRevision > cursor`, including soft-deleted tombstones (`deletedAt != null`).
6. **Safe First Sync**:
   - When an existing offline Android device first opts into an account (`cursor = 0`), Android enqueues existing local profiles, medicines, and schedule entries with `isFirstSync = true`.
   - The server merges incoming entities by stable ID without wiping pre-existing server records, and Android merges pulled server records by stable ID without wiping local offline history.
   - Historical entries synced during first sync or delta pull **never** fire alarms, nagging alerts, or carrier SMS (`suppressNotificationReplay = true`).
7. **Deterministic Conflict Resolution**:
   - **Profiles & Medicines**: Last-Write-Wins (LWW) comparing `clientUpdatedAt` (UTC ISO-8601). If timestamps are equal, the existing server revision wins (deterministic tie-breaker). When an incoming write loses or overwrites a concurrent edit from a different device/origin since the client's `baseRevision`, a record is written to `sync_conflicts` for transparent audit in the Web Portal (`/sync`).
   - **Schedule / Dose History (`ScheduleEntry`)**:
     - **Clinical Terminal Precedence**: A human-logged terminal status (`TAKEN_ON_TIME`, `TAKEN_LATE`, `SKIPPED`) is never overwritten by an automated `PENDING` or `MISSED` status unless the incoming operation explicitly carries `isUndo: true` with a newer `clientUpdatedAt`.
     - **Competing Terminal Edits** (e.g., phone logged `TAKEN_ON_TIME` offline while web logged `SKIPPED` or edited notes): Latest `clientUpdatedAt` wins; exact timestamp ties prefer `ANDROID_LOCAL` over `WEB_PORTAL`. The losing version is preserved in `sync_conflicts` (`resolution`, `winningOrigin`, `losingSnapshot`) so the user can inspect and reconcile manually if desired.
8. **Deletion Handling (Tombstones)**:
   - Deleting a profile, medicine, or schedule entry writes a soft-delete tombstone (`deletedAt`, incremented `syncRevision`) rather than hard-deleting immediately, so offline peers reliably receive deletions on reconnect.
   - Deleting a medicine cascades tombstones to future `PENDING` entries while preserving completed historical dose logs unless explicitly purged.
9. **Timezone Handling**:
   - Matching Android's `ScheduleEntry.scheduledDateTime` (`LocalDateTime`) and Dosezy's "Doses Shift With You" behavior, scheduled slots store `scheduledLocalDateTime` (`YYYY-MM-DDTHH:mm`) plus `timezoneId` (IANA zone, e.g., `America/New_York`).
   - Actual consumption timestamps store both `takenAtUtc` (exact ISO-8601 UTC instant for accurate cross-timezone ordering and conflict resolution) and `takenAtLocal` (`YYYY-MM-DDTHH:mm`).
10. **Verification Honesty & Privacy Minimization**:
    - `verificationSource` enum:
      - `LOCAL_DEVICE_UNVERIFIED`
      - `LOCAL_PHOTO_VERIFIED`
      - `LOCAL_LOCATION_VERIFIED`
      - `LOCAL_PHOTO_AND_LOCATION`
      - `WEB_SELF_REPORTED`
    - Web Portal mutations **always** assign `origin = "WEB_PORTAL"` and `verificationSource = "WEB_SELF_REPORTED"`. The server rejects any web attempt to assert `LOCAL_PHOTO_*` or `LOCAL_LOCATION_*`.
    - **Local-by-default privacy**: Confirmation photos, GPS coordinates/saved places, and emergency/SMS contact phone numbers are never included in default sync payloads. A separate Android opt-in can upload resized, metadata-free dose thumbnails to the signed-in web dashboard. Originals remain local; public share links never include photos.
    - Explicit opt-in consent scopes (`sync_consent_scopes`):
      - `syncMedicationAndSchedule` (required when sync is enabled)
      - `syncClinicalProfileNotes` (allergies & medical conditions — opt-in, default `false`)
      - `syncVerificationBadges` (boolean/enum verification badge only — never raw photos or GPS coords — default `false`)
      - `syncContactDetails` (profile contact phone number — default `false`)
    - Server logs and error responses **never** log medication names, dosages, dose notes, allergies, contact numbers, passwords, or auth tokens.
11. **Retry, Automatic Reconnect & Explicit Sync States**:
    - Android tracks explicit states: `OFFLINE_ONLY`, `IDLE`, `SYNCING`, `SYNCED`, `SYNCED_WITH_CONFLICTS`, `RETRY_SCHEDULED`, `AUTH_REQUIRED`, `ERROR`.
    - Failed push attempts increment `retryCount` with capped exponential backoff (`15s`, `30s`, `60s`, `120s`, `300s`, max 5m).
    - When opt-in sync is enabled, `DozyncAutoSyncScheduler` registers an Android `ConnectivityManager.NetworkCallback` (for immediate foreground offline→online reconciliation + debounced 1.5s push on live edits) AND schedules a non-exported `DozyncReconnectSyncJobService` via `JobScheduler` (`NETWORK_TYPE_ANY`, exponential backoff, persisted across reboots) so offline edits reconcile automatically on reconnect even after process death. When sync is disabled (`OFFLINE_ONLY`), zero callbacks are registered and zero jobs are scheduled.

---

## Endpoints Summary (`/api/v1/*`)

| Method & Path | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /api/v1/health` | Public | Health check, app version, protocol version, DB connectivity |
| `POST /api/v1/auth/register` | Public | Create synthetic/user account + register mobile device token |
| `POST /api/v1/auth/login` | Public | Authenticate email/password + issue per-device bearer token |
| `POST /api/v1/auth/logout` | Bearer | Revoke current mobile device bearer token |
| `GET /api/v1/sync/status` | Bearer | Current account `syncRevision`, consent scopes, device info, unresolved conflicts count |
| `POST /api/v1/sync` | Bearer | Atomic delta push (idempotent outbox mutations) + delta pull (`sinceCursor`) |
| `GET /api/v1/sync/pull` | Bearer | Delta pull only (`?cursor=0&limit=500`) |
| `POST /api/v1/sync/push` | Bearer | Idempotent push only |


## Private dose-photo thumbnails

Android has a separate, default-off consent setting for syncing resized, metadata-free JPEG thumbnails over HTTPS. The signed-in web dashboard can display and remove them. Public analytics links never include photos. Removing a web photo prevents automatic re-upload; the original remains on Android. The device endpoint is PUT /api/v1/doses/:entryId/photo and requires a valid bearer token.
