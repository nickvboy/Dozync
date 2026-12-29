package com.example.dosezy.notifications.sms

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import com.example.dosezy.BuildConfig
import com.example.dosezy.data.model.User
import com.example.dosezy.utils.LocaleHelper
import com.example.dosezy.utils.TimeFormatUtils
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.LocalDateTime
import java.util.UUID

enum class SmsDeliveryStatus {
    QUEUED,
    SENT,
    FAILED,
    DENIED,
    UNSUPPORTED
}

enum class SmsSendOutcome {
    QUEUED,
    SENT,
    FAILED
}

data class SmsDispatchSummary(
    val queued: Int = 0,
    val sent: Int = 0,
    val failed: Int = 0,
    val skippedDuplicates: Int = 0,
    val denied: Boolean = false,
    val unsupported: Boolean = false
)

data class SmsStatusSnapshot(
    val status: SmsDeliveryStatus,
    val timestampMillis: Long,
    val detail: String = ""
)

interface SmsTransport {
    fun isSupported(context: Context): Boolean
    fun send(
        context: Context,
        dispatchId: String,
        approvalKey: String,
        recipientName: String,
        recipientPhone: String,
        body: String
    ): SmsSendOutcome
}

object SmsNotificationManager {
    internal const val PREFS_NAME = "sms_notifications"
    internal const val ACTION_SMS_SENT_STATUS = "com.example.dosezy.action.SMS_SENT_STATUS"
    internal const val EXTRA_DISPATCH_ID = "sms_dispatch_id"
    internal const val EXTRA_DEDUP_KEY = "sms_dedup_key"
    internal const val EXTRA_USER_ID = "sms_user_id"

    private const val DEBUG_FAKE_ENABLED = "debug_fake_transport_enabled"
    private const val DEBUG_FAKE_MODE = "debug_fake_transport_mode"
    private const val DEBUG_CAPTURE_FILE = "debug-sms-captures.json"
    private const val DEDUP_RETENTION_MS = 7L * 24L * 60L * 60L * 1000L

    private val lock = Any()

    @Volatile
    internal var transportOverride: SmsTransport? = null

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun isEnabled(context: Context, userId: String?): Boolean {
        if (userId.isNullOrBlank()) return false
        val settings = prefs(context)
        return !settings.getBoolean("sms_draft_$userId", false) &&
            settings.getBoolean("sms_enabled_$userId", false)
    }

    fun setEnabled(context: Context, userId: String?, enabled: Boolean) {
        if (userId.isNullOrBlank()) return
        val editor = prefs(context).edit().putBoolean("sms_enabled_$userId", enabled)
        if (enabled) editor.remove("sms_draft_$userId")
        editor.apply()
    }

    fun isDraftEnabled(context: Context, userId: String?): Boolean =
        !userId.isNullOrBlank() && prefs(context).getBoolean("sms_draft_$userId", false)

    fun setDraftEnabled(context: Context, userId: String?, enabled: Boolean) {
        if (userId.isNullOrBlank()) return
        val editor = prefs(context).edit().putBoolean("sms_draft_$userId", enabled)
        if (enabled) editor.putBoolean("sms_enabled_$userId", false)
        editor.apply()
    }

    fun approvalDraft(context: Context, user: User?, approvalTime: LocalDateTime): Intent? {
        if (user == null || !isDraftEnabled(context, user.userId)) return null
        val recipients = SmsContactStore.optedInRecipients(context, user.userId)
            .map { SmsContactStore.normalizePhone(it.phone) }
        if (recipients.isEmpty()) return null
        val body = formatApprovalMessage(context, user, approvalTime, getCustomMessage(context, user.userId))
        return Intent(Intent.ACTION_SENDTO, android.net.Uri.parse("smsto:${recipients.joinToString(";")}"))
            .putExtra("sms_body", body)
    }

    fun getCustomMessage(context: Context, userId: String?): String {
        if (userId.isNullOrBlank()) return ""
        return prefs(context).getString("sms_custom_message_$userId", "") ?: ""
    }

    fun setCustomMessage(context: Context, userId: String?, message: String) {
        if (userId.isNullOrBlank()) return
        prefs(context).edit().putString("sms_custom_message_$userId", message).apply()
    }

    fun hasSmsPermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS) ==
            PackageManager.PERMISSION_GRANTED

    fun isSmsSupported(context: Context): Boolean = activeTransport(context).isSupported(context)

    fun getLastStatus(context: Context, userId: String?): SmsStatusSnapshot? {
        if (userId.isNullOrBlank()) return null
        val raw = prefs(context).getString("sms_last_status_$userId", null) ?: return null
        return try {
            val obj = JSONObject(raw)
            val status = SmsDeliveryStatus.valueOf(obj.getString("status"))
            SmsStatusSnapshot(
                status = status,
                timestampMillis = obj.optLong("timestampMillis", 0L),
                detail = obj.optString("detail", "")
            )
        } catch (_: Exception) {
            null
        }
    }

    fun extractFirstName(fullName: String?): String {
        val first = fullName?.trim()?.split(Regex("\\s+"))?.firstOrNull()?.trim().orEmpty()
        return first.ifEmpty { "User" }
    }

    /**
     * Formats the fixed caregiver SMS header using the profile's first name and preferred time format,
     * optionally appending custom text on a new line. Never includes medicine name, location, or photo.
     */
    fun formatApprovalMessage(
        context: Context,
        user: User?,
        approvalTime: LocalDateTime,
        customMessage: String?
    ): String {
        val firstName = extractFirstName(user?.fullName)
        val timeFormat = TimeFormatUtils.resolve(user?.timeFormat, context)
        val userLang = user?.language ?: LocaleHelper.getSavedLanguage(context)
        val locale = LocaleHelper.getLocale(userLang, context)
        val formattedTime = TimeFormatUtils.formatTime(approvalTime, timeFormat, locale)
        val header = "Hello, $firstName took their pill dose at $formattedTime"
        val trimmedCustom = customMessage?.trim().orEmpty()
        return if (trimmedCustom.isEmpty()) header else "$header\n$trimmedCustom"
    }

    internal fun buildApprovalKey(userId: String, entryIds: List<String>): String {
        val canonical = entryIds.map { it.trim() }.filter { it.isNotEmpty() }.distinct().sorted()
        return "$userId:${canonical.joinToString(",")}"
    }

    /**
     * Sends one SMS per unique opted-in contact for a successful full-screen alarm Slide to Take approval.
     * Deduplicates across grouped alarms, repeated triggers, and process restarts.
     * Never throws and never blocks or rolls back medication logging.
     */
    fun dispatchApprovalSms(
        context: Context,
        user: User?,
        entryIds: List<String>,
        approvalTime: LocalDateTime = LocalDateTime.now()
    ): SmsDispatchSummary {
        val appContext = context.applicationContext
        val userId = user?.userId ?: return SmsDispatchSummary()
        val canonicalEntries = entryIds.map { it.trim() }.filter { it.isNotEmpty() }.distinct().sorted()
        if (canonicalEntries.isEmpty()) return SmsDispatchSummary()
        if (!isEnabled(appContext, userId)) return SmsDispatchSummary()

        val recipients = SmsContactStore.optedInRecipients(appContext, userId)
        if (recipients.isEmpty()) return SmsDispatchSummary()

        val nowMs = System.currentTimeMillis()
        if (!hasSmsPermission(appContext)) {
            recordLastStatus(appContext, userId, SmsDeliveryStatus.DENIED, nowMs, "SEND_SMS denied")
            return SmsDispatchSummary(denied = true)
        }

        val transport = activeTransport(appContext)
        if (!transport.isSupported(appContext)) {
            recordLastStatus(appContext, userId, SmsDeliveryStatus.UNSUPPORTED, nowMs, "Telephony unavailable")
            return SmsDispatchSummary(unsupported = true)
        }

        val approvalKey = buildApprovalKey(userId, canonicalEntries)
        val customText = getCustomMessage(appContext, userId)
        val messageBody = formatApprovalMessage(appContext, user, approvalTime, customText)

        var queued = 0
        var sent = 0
        var failed = 0
        var skipped = 0

        for (recipient in recipients) {
            val normalizedPhone = SmsContactStore.normalizePhone(recipient.phone)
            if (normalizedPhone.isEmpty()) continue
            val dedupKey = "$approvalKey|$normalizedPhone"
            val dispatchId = claimDispatchSlot(appContext, dedupKey, nowMs)
            if (dispatchId == null) {
                skipped += 1
                continue
            }
            val outcome = try {
                transport.send(
                    context = appContext,
                    dispatchId = dispatchId,
                    approvalKey = approvalKey,
                    recipientName = recipient.name,
                    recipientPhone = recipient.phone,
                    body = messageBody
                )
            } catch (_: Exception) {
                SmsSendOutcome.FAILED
            }
            when (outcome) {
                SmsSendOutcome.QUEUED -> {
                    queued += 1
                    recordLastStatus(appContext, userId, SmsDeliveryStatus.QUEUED, nowMs)
                }
                SmsSendOutcome.SENT -> {
                    sent += 1
                    updateDispatchSlot(appContext, dedupKey, dispatchId, SmsDeliveryStatus.SENT, nowMs)
                    recordLastStatus(appContext, userId, SmsDeliveryStatus.SENT, nowMs)
                }
                SmsSendOutcome.FAILED -> {
                    failed += 1
                    updateDispatchSlot(appContext, dedupKey, dispatchId, SmsDeliveryStatus.FAILED, nowMs)
                    recordLastStatus(appContext, userId, SmsDeliveryStatus.FAILED, nowMs)
                }
            }
        }

        return SmsDispatchSummary(
            queued = queued,
            sent = sent,
            failed = failed,
            skippedDuplicates = skipped
        )
    }

    internal fun markDeliveryResult(
        context: Context,
        userId: String?,
        dedupKey: String?,
        dispatchId: String?,
        sent: Boolean,
        detail: String = ""
    ) {
        val appContext = context.applicationContext
        val nowMs = System.currentTimeMillis()
        val newStatus = if (sent) SmsDeliveryStatus.SENT else SmsDeliveryStatus.FAILED
        if (!dedupKey.isNullOrBlank() && !dispatchId.isNullOrBlank()) {
            updateDispatchSlot(appContext, dedupKey, dispatchId, newStatus, nowMs)
        }
        if (!userId.isNullOrBlank()) {
            recordLastStatus(appContext, userId, newStatus, nowMs, detail)
        }
    }

    private fun claimDispatchSlot(context: Context, dedupKey: String, nowMs: Long): String? = synchronized(lock) {
        val sp = prefs(context)
        val map = loadDedupMap(sp, nowMs)
        val existing = map.optJSONObject(dedupKey)
        if (existing != null) {
            val status = existing.optString("status", "")
            if (status == SmsDeliveryStatus.QUEUED.name || status == SmsDeliveryStatus.SENT.name) {
                return null
            }
        }
        val dispatchId = UUID.randomUUID().toString()
        val entry = JSONObject().apply {
            put("dispatchId", dispatchId)
            put("status", SmsDeliveryStatus.QUEUED.name)
            put("timestampMillis", nowMs)
        }
        map.put(dedupKey, entry)
        // Guard: Commit synchronously before sending so process restarts cannot double-send.
        sp.edit().putString("sms_dedup_records", map.toString()).commit()
        return dispatchId
    }

    private fun updateDispatchSlot(
        context: Context,
        dedupKey: String,
        dispatchId: String,
        status: SmsDeliveryStatus,
        nowMs: Long
    ) = synchronized(lock) {
        val sp = prefs(context)
        val map = loadDedupMap(sp, nowMs)
        val existing = map.optJSONObject(dedupKey)
        if (existing != null && existing.optString("dispatchId") == dispatchId) {
            existing.put("status", status.name)
            existing.put("timestampMillis", nowMs)
            map.put(dedupKey, existing)
            sp.edit().putString("sms_dedup_records", map.toString()).commit()
        }
    }

    private fun loadDedupMap(sp: android.content.SharedPreferences, nowMs: Long): JSONObject {
        val raw = sp.getString("sms_dedup_records", null) ?: return JSONObject()
        return try {
            val parsed = JSONObject(raw)
            val pruned = JSONObject()
            val keys = parsed.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                val obj = parsed.optJSONObject(key) ?: continue
                val ts = obj.optLong("timestampMillis", 0L)
                if (nowMs - ts <= DEDUP_RETENTION_MS) {
                    pruned.put(key, obj)
                }
            }
            pruned
        } catch (_: Exception) {
            JSONObject()
        }
    }

    private fun recordLastStatus(
        context: Context,
        userId: String,
        status: SmsDeliveryStatus,
        timestampMillis: Long,
        detail: String = ""
    ) {
        val obj = JSONObject().apply {
            put("status", status.name)
            put("timestampMillis", timestampMillis)
            put("detail", detail)
        }
        prefs(context).edit().putString("sms_last_status_$userId", obj.toString()).apply()
    }

    private fun activeTransport(context: Context): SmsTransport {
        transportOverride?.let { return it }
        if (BuildConfig.DEBUG && prefs(context).getBoolean(DEBUG_FAKE_ENABLED, false)) {
            return DebugCaptureSmsTransport
        }
        return CarrierSmsTransport
    }

    internal fun debugCaptureFile(context: Context): File =
        File(context.applicationContext.noBackupFilesDir, DEBUG_CAPTURE_FILE)

    private object CarrierSmsTransport : SmsTransport {
        override fun isSupported(context: Context): Boolean {
            val pm = context.packageManager
            return pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY) && resolveSmsManager(context) != null
        }

        override fun send(
            context: Context,
            dispatchId: String,
            approvalKey: String,
            recipientName: String,
            recipientPhone: String,
            body: String
        ): SmsSendOutcome {
            val manager = resolveSmsManager(context) ?: return SmsSendOutcome.FAILED
            val userId = approvalKey.substringBefore(":", "")
            val dedupKey = "$approvalKey|${SmsContactStore.normalizePhone(recipientPhone)}"
            val parts = manager.divideMessage(body)
            return if (parts.size <= 1) {
                val sentIntent = createSentPendingIntent(context, dispatchId, dedupKey, userId, 0)
                manager.sendTextMessage(recipientPhone, null, body, sentIntent, null)
                SmsSendOutcome.QUEUED
            } else {
                val sentIntents = ArrayList<PendingIntent>(parts.size)
                for (i in parts.indices) {
                    sentIntents.add(createSentPendingIntent(context, dispatchId, dedupKey, userId, i))
                }
                manager.sendMultipartTextMessage(recipientPhone, null, parts, sentIntents, null)
                SmsSendOutcome.QUEUED
            }
        }

        @Suppress("DEPRECATION")
        private fun resolveSmsManager(context: Context): SmsManager? = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(SmsManager::class.java)
            } else {
                SmsManager.getDefault()
            }
        } catch (_: Exception) {
            null
        }

        private fun createSentPendingIntent(
            context: Context,
            dispatchId: String,
            dedupKey: String,
            userId: String,
            partIndex: Int
        ): PendingIntent {
            val intent = Intent(context, SmsSentStatusReceiver::class.java).apply {
                action = ACTION_SMS_SENT_STATUS
                putExtra(EXTRA_DISPATCH_ID, dispatchId)
                putExtra(EXTRA_DEDUP_KEY, dedupKey)
                putExtra(EXTRA_USER_ID, userId)
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val requestCode = (dispatchId.hashCode() * 31) + partIndex
            return PendingIntent.getBroadcast(context, requestCode, intent, flags)
        }
    }

    /**
     * Debug-only fake transport activated exclusively when BuildConfig.DEBUG is true and
     * `debug_fake_transport_enabled` is explicitly set in `sms_notifications.xml`.
     * Captures attempts to `no_backup/debug-sms-captures.json` without invoking SmsManager.
     */
    private object DebugCaptureSmsTransport : SmsTransport {
        override fun isSupported(context: Context): Boolean {
            val mode = prefs(context).getString(DEBUG_FAKE_MODE, "sent") ?: "sent"
            return mode != "unsupported"
        }

        override fun send(
            context: Context,
            dispatchId: String,
            approvalKey: String,
            recipientName: String,
            recipientPhone: String,
            body: String
        ): SmsSendOutcome {
            val mode = prefs(context).getString(DEBUG_FAKE_MODE, "sent") ?: "sent"
            val outcome = when (mode) {
                "queued" -> SmsSendOutcome.QUEUED
                "failed" -> SmsSendOutcome.FAILED
                else -> SmsSendOutcome.SENT
            }
            synchronized(lock) {
                val file = debugCaptureFile(context)
                file.parentFile?.mkdirs()
                val arr = if (file.exists()) {
                    runCatching { JSONArray(file.readText()) }.getOrElse { JSONArray() }
                } else {
                    JSONArray()
                }
                val record = JSONObject().apply {
                    put("timestampMillis", System.currentTimeMillis())
                    put("dispatchId", dispatchId)
                    put("approvalKey", approvalKey)
                    put("recipientName", recipientName)
                    put("recipientPhone", recipientPhone)
                    put("normalizedPhone", SmsContactStore.normalizePhone(recipientPhone))
                    put("body", body)
                    put("outcome", outcome.name)
                }
                arr.put(record)
                file.writeText(arr.toString(2))
            }
            return outcome
        }
    }
}
