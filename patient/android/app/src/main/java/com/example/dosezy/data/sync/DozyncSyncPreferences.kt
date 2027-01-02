package com.example.dosezy.data.sync

import android.content.Context
import java.util.UUID

/**
 * Stores opt-in sync configuration and cursor state locally on device.
 * Sync is disabled (OFFLINE_ONLY) by default; excluded from Android Auto Backup so tokens never leak.
 */
object DozyncSyncPreferences {
    const val PREFS_NAME = "dozync_sync_prefs"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_SERVER_URL = "server_base_url"
    private const val KEY_DEVICE_ID = "device_id"
    private const val KEY_DEVICE_TOKEN = "device_token"
    private const val KEY_WEB_PROFILES = "web_profile_ids"
    private const val KEY_LAST_CURSOR = "last_cursor"
    private const val KEY_SYNC_STATE = "sync_state"
    private const val KEY_LAST_SYNCED_AT = "last_synced_at"
    private const val KEY_LAST_ERROR = "last_error"
    private const val KEY_FIRST_SYNC_COMPLETED = "first_sync_completed"
    private const val KEY_CONSENT_CLINICAL_NOTES = "consent_clinical_notes"
    private const val KEY_CONSENT_VERIFICATION_BADGES = "consent_verification_badges"
    private const val KEY_CONSENT_CONTACT_DETAILS = "consent_contact_details"
    private const val KEY_CONSENT_DOSE_PHOTOS = "consent_dose_photo_thumbnails"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun isEnabled(context: Context): Boolean = prefs(context).getBoolean(KEY_ENABLED, false)

    fun getServerBaseUrl(context: Context): String =
        prefs(context).getString(KEY_SERVER_URL, "") ?: ""

    fun getOrCreateDeviceId(context: Context): String {
        val p = prefs(context)
        val existing = p.getString(KEY_DEVICE_ID, null)
        if (!existing.isNullOrBlank()) return existing
        val created = "android_${UUID.randomUUID()}"
        p.edit().putString(KEY_DEVICE_ID, created).apply()
        return created
    }

    fun getDeviceToken(context: Context): String? =
        prefs(context).getString(KEY_DEVICE_TOKEN, null)?.takeIf { it.isNotBlank() }

    internal fun webProfiles(context: Context): Set<String>? = prefs(context).getStringSet(KEY_WEB_PROFILES, null)

    internal fun syncsProfile(context: Context, profileId: String): Boolean =
        isEnabled(context) && (webProfiles(context)?.contains(profileId) ?: true)

    fun getLastCursor(context: Context): Int = prefs(context).getInt(KEY_LAST_CURSOR, 0)

    fun isFirstSyncCompleted(context: Context): Boolean =
        prefs(context).getBoolean(KEY_FIRST_SYNC_COMPLETED, false)

    fun getSyncState(context: Context): SyncState {
        if (!isEnabled(context)) return SyncState.OFFLINE_ONLY
        val raw = prefs(context).getString(KEY_SYNC_STATE, SyncState.IDLE.name)
        return runCatching { SyncState.valueOf(raw ?: SyncState.IDLE.name) }.getOrDefault(SyncState.IDLE)
    }

    fun getLastSyncedAt(context: Context): String? =
        prefs(context).getString(KEY_LAST_SYNCED_AT, null)

    fun getLastError(context: Context): String? =
        prefs(context).getString(KEY_LAST_ERROR, null)

    fun getConsentConfig(context: Context): SyncConsentConfig {
        val p = prefs(context)
        return SyncConsentConfig(
            syncMedicationAndSchedule = true,
            syncClinicalProfileNotes = p.getBoolean(KEY_CONSENT_CLINICAL_NOTES, false),
            syncVerificationBadges = p.getBoolean(KEY_CONSENT_VERIFICATION_BADGES, false),
            syncContactDetails = p.getBoolean(KEY_CONSENT_CONTACT_DETAILS, false),
            syncDosePhotoThumbnails = p.getBoolean(KEY_CONSENT_DOSE_PHOTOS, false)
        )
    }

    fun saveConsentConfig(context: Context, config: SyncConsentConfig) {
        prefs(context).edit()
            .putBoolean(KEY_CONSENT_CLINICAL_NOTES, config.syncClinicalProfileNotes)
            .putBoolean(KEY_CONSENT_VERIFICATION_BADGES, config.syncVerificationBadges)
            .putBoolean(KEY_CONSENT_CONTACT_DETAILS, config.syncContactDetails)
            .putBoolean(KEY_CONSENT_DOSE_PHOTOS, config.syncDosePhotoThumbnails)
            .apply()
    }

    fun configureAccount(
        context: Context,
        serverBaseUrl: String,
        deviceToken: String,
        deviceId: String? = null,
        restrictToWebProfiles: Boolean = false
    ) {
        val normalizedUrl = serverBaseUrl.trim().trimEnd('/')
        val resolvedDeviceId = deviceId?.takeIf { it.isNotBlank() } ?: getOrCreateDeviceId(context)
        val editor = prefs(context).edit()
            .putBoolean(KEY_ENABLED, true)
            .putString(KEY_SERVER_URL, normalizedUrl)
            .putString(KEY_DEVICE_ID, resolvedDeviceId)
            .putString(KEY_DEVICE_TOKEN, deviceToken.trim())
            .putInt(KEY_LAST_CURSOR, 0)
            .putBoolean(KEY_FIRST_SYNC_COMPLETED, false)
            .remove(KEY_LAST_SYNCED_AT)
            .putBoolean(KEY_CONSENT_DOSE_PHOTOS, false)
            .putString(KEY_SYNC_STATE, SyncState.IDLE.name)
            .remove(KEY_LAST_ERROR)
        if (restrictToWebProfiles) editor.putStringSet(KEY_WEB_PROFILES, emptySet())
        editor.apply()
    }

    fun updateSyncOutcome(
        context: Context,
        state: SyncState,
        nextCursor: Int? = null,
        syncedAtIso: String? = null,
        errorSummary: String? = null,
        markFirstSyncCompleted: Boolean = false,
        webProfileIds: Set<String>? = null
    ) {
        val editor = prefs(context).edit().putString(KEY_SYNC_STATE, state.name)
        if (nextCursor != null) editor.putInt(KEY_LAST_CURSOR, nextCursor)
        if (syncedAtIso != null) editor.putString(KEY_LAST_SYNCED_AT, syncedAtIso)
        if (errorSummary != null) editor.putString(KEY_LAST_ERROR, errorSummary) else editor.remove(KEY_LAST_ERROR)
        if (webProfileIds != null) editor.putStringSet(KEY_WEB_PROFILES, webProfileIds)
        if (markFirstSyncCompleted) editor.putBoolean(KEY_FIRST_SYNC_COMPLETED, true)
        // A successfully applied Room delta and its cursor must survive a process restart.
        if (nextCursor != null) editor.commit() else editor.apply()
    }

    /**
     * Disables sync and clears credentials while preserving 100% of local Room data.
     */
    fun disconnect(context: Context) {
        prefs(context).edit()
            .putBoolean(KEY_ENABLED, false)
            .putBoolean(KEY_CONSENT_DOSE_PHOTOS, false)
            .remove(KEY_DEVICE_TOKEN)
            .remove(KEY_WEB_PROFILES)
            .putInt(KEY_LAST_CURSOR, 0)
            .putBoolean(KEY_FIRST_SYNC_COMPLETED, false)
            .putString(KEY_SYNC_STATE, SyncState.OFFLINE_ONLY.name)
            .remove(KEY_LAST_ERROR)
            .apply()
    }
}
