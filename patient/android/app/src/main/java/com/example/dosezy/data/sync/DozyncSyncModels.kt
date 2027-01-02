package com.example.dosezy.data.sync

enum class SyncState {
    OFFLINE_ONLY,
    IDLE,
    SYNCING,
    SYNCED,
    SYNCED_WITH_CONFLICTS,
    RETRY_SCHEDULED,
    AUTH_REQUIRED,
    ERROR
}

enum class SyncEntityType {
    PROFILE,
    MEDICINE,
    SCHEDULE_ENTRY
}

enum class SyncOperationType {
    UPSERT,
    DELETE
}

enum class SyncVerificationSource {
    LOCAL_DEVICE_UNVERIFIED,
    LOCAL_PHOTO_VERIFIED,
    LOCAL_LOCATION_VERIFIED,
    LOCAL_PHOTO_AND_LOCATION,
    WEB_SELF_REPORTED
}

/**
 * Local-by-default privacy scopes for opt-in sync.
 * GPS and SMS contacts remain local. Dose photos are sent only as small thumbnails
 * with the separate, explicit syncDosePhotoThumbnails opt-in.
 */
data class SyncConsentConfig(
    val syncMedicationAndSchedule: Boolean = true,
    val syncClinicalProfileNotes: Boolean = false,
    val syncVerificationBadges: Boolean = false,
    val syncContactDetails: Boolean = false,
    val syncDosePhotoThumbnails: Boolean = false
)

data class SyncOutboxItem(
    val idempotencyKey: String,
    val entityType: SyncEntityType,
    val entityId: String,
    val operation: SyncOperationType,
    val payloadJson: String?,
    val clientUpdatedAtIso: String,
    val baseRevision: Int? = null,
    val retryCount: Int = 0,
    val nextRetryAtMs: Long = 0L,
    val lastError: String? = null,
    val createdAtMs: Long = System.currentTimeMillis()
)

data class SyncStatusSnapshot(
    val enabled: Boolean,
    val serverBaseUrl: String,
    val deviceId: String,
    val state: SyncState,
    val lastCursor: Int,
    val lastSyncedAtIso: String?,
    val pendingOutboxCount: Int,
    val lastError: String?,
    val consent: SyncConsentConfig
)

data class SyncCycleResult(
    val state: SyncState,
    val pushedCount: Int = 0,
    val duplicateCount: Int = 0,
    val conflictCount: Int = 0,
    val pulledProfiles: Int = 0,
    val pulledMedicines: Int = 0,
    val pulledSchedules: Int = 0,
    val nextCursor: Int = 0,
    val shouldRefreshFutureAlarms: Boolean = false,
    val webProfileIds: List<String> = emptyList(),
    val errorSummary: String? = null
)
