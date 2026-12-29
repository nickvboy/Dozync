package com.example.dosezy.data.sync

import android.content.Context
import androidx.annotation.VisibleForTesting
import com.example.dosezy.BuildConfig
import java.util.UUID
import org.json.JSONObject

/**
 * Stores opt-in sync configuration and cursor state locally on device.
 * Sync is disabled (OFFLINE_ONLY) by default; excluded from Android Auto Backup so tokens never leak.
 */
object DozyncSyncPreferences {
    const val PREFS_NAME = "dozync_sync_prefs"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_SERVER_URL = "server_base_url"
    private const val KEY_DEVICE_ID = "device_id"
    private const val KEY_DEVICE_TOKEN = "protected_device_token"
    private const val KEY_ACCOUNT = "portal_account_id"
    private const val KEY_EMAIL = "portal_email"
    private const val KEY_LINKS = "portal_profile_links"

    // Unit tests substitute an in-memory vault. Production always uses Android Keystore.
    @VisibleForTesting
    internal var testToken: String? = null
        private set
    private const val KEY_LAST_CURSOR = "last_cursor"
    private const val KEY_SYNC_STATE = "sync_state"
    private const val KEY_LAST_SYNCED_AT = "last_synced_at"
    private const val KEY_LAST_ERROR = "last_error"
    private const val KEY_FIRST_SYNC_COMPLETED = "first_sync_completed"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun isEnabled(context: Context): Boolean = prefs(context).getBoolean(KEY_ENABLED, false) && (accountId(context) != null || testToken != null)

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

    fun accountId(context: Context): String? = prefs(context).getString(KEY_ACCOUNT, null)

    fun email(context: Context): String? = prefs(context).getString(KEY_EMAIL, null)

    fun links(context: Context): Map<String, String> {
        val json = JSONObject(prefs(context).getString(KEY_LINKS, "{}") ?: "{}")
        return json.keys().asSequence().associateWith { json.getString(it) }
    }

    fun remoteProfileId(context: Context, localId: String): String? =
        links(context)[localId] ?: localId.takeIf { testToken != null }

    private fun scope(context: Context): String = "${accountId(context)}|${getServerBaseUrl(context)}"

    fun getDeviceToken(context: Context): String? =
        testToken ?: prefs(context).getString(KEY_DEVICE_TOKEN, null)?.let {
            runCatching { DozyncTokenVault.open(it, scope(context)) }.getOrNull()
        }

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

    fun getConsentConfig(): SyncConsentConfig = SyncConsentConfig()

    @VisibleForTesting
    internal fun configureAccount(context: Context, serverBaseUrl: String, deviceToken: String, deviceId: String? = null) {
        check(BuildConfig.DEBUG)
        testToken = deviceToken
        prefs(context).edit().putBoolean(KEY_ENABLED, true)
            .putString(KEY_SERVER_URL, serverBaseUrl)
            .putString(KEY_DEVICE_ID, deviceId ?: getOrCreateDeviceId(context)).apply()
    }

    internal fun bindProfile(context: Context, session: PortalSession, links: Map<String, String>) {
        check(prefs(context).edit()
            .putString(KEY_ACCOUNT, session.accountId)
            .putString(KEY_EMAIL, session.email)
            .putString(KEY_SERVER_URL, session.baseUrl)
            .putString(KEY_LINKS, JSONObject(links).toString())
            .commit()) { "Unable to save the profile link." }
    }

    internal fun saveSession(context: Context, session: PortalSession, links: Map<String, String>) {
        val encrypted = DozyncTokenVault.seal(session.token, "${session.accountId}|${session.baseUrl}")
        check(prefs(context).edit()
            .remove("device_token")
            .putBoolean(KEY_ENABLED, true)
            .putString(KEY_ACCOUNT, session.accountId)
            .putString(KEY_EMAIL, session.email)
            .putString(KEY_SERVER_URL, session.baseUrl)
            .putString(KEY_DEVICE_ID, session.deviceId)
            .putString(KEY_DEVICE_TOKEN, encrypted)
            .putString(KEY_LINKS, JSONObject(links).toString())
            .putInt(KEY_LAST_CURSOR, 0)
            .putString(KEY_SYNC_STATE, SyncState.IDLE.name)
            .remove(KEY_LAST_ERROR)
            .commit()) { "Unable to save the portal connection." }
    }

    internal fun removeLegacyCredential(context: Context) {
        val p = prefs(context)
        if (p.contains("device_token")) {
            p.edit().remove("device_token").putBoolean(KEY_ENABLED, false).commit()
        }
    }

    fun updateSyncOutcome(
        context: Context,
        state: SyncState,
        nextCursor: Int? = null,
        syncedAtIso: String? = null,
        errorSummary: String? = null,
        markFirstSyncCompleted: Boolean = false
    ) {
        val editor = prefs(context).edit().putString(KEY_SYNC_STATE, state.name)
        if (nextCursor != null) editor.putInt(KEY_LAST_CURSOR, nextCursor)
        if (syncedAtIso != null) editor.putString(KEY_LAST_SYNCED_AT, syncedAtIso)
        if (errorSummary != null) editor.putString(KEY_LAST_ERROR, errorSummary) else editor.remove(KEY_LAST_ERROR)
        if (markFirstSyncCompleted) editor.putBoolean(KEY_FIRST_SYNC_COMPLETED, true)
        editor.apply()
    }

    /**
     * Disables sync and clears credentials while preserving 100% of local Room data.
     */
    fun disconnect(context: Context) {
        testToken = null
        prefs(context).edit()
            .putBoolean(KEY_ENABLED, false)
            .remove(KEY_DEVICE_TOKEN)
            .remove("device_token")
            .putString(KEY_SYNC_STATE, SyncState.OFFLINE_ONLY.name)
            .remove(KEY_LAST_ERROR)
            .commit()
    }
}
