package com.example.dosezy.data.sync

import android.content.Context
import android.os.Build
import com.example.dosezy.BuildConfig
import java.net.URI
import androidx.annotation.RequiresApi
import androidx.room.withTransaction
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.model.AlarmSound
import com.example.dosezy.data.model.DosageUnit
import com.example.dosezy.data.model.Frequency
import com.example.dosezy.data.model.FrequencyPattern
import com.example.dosezy.data.model.Gender
import com.example.dosezy.data.model.Language
import com.example.dosezy.data.model.MedicationStatus
import com.example.dosezy.data.model.Medicine
import com.example.dosezy.data.model.PillShape
import com.example.dosezy.data.model.ReminderType
import com.example.dosezy.data.model.ScheduleEntry
import com.example.dosezy.data.model.Theme
import com.example.dosezy.data.model.TimeFormat
import com.example.dosezy.data.model.User
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID

/**
 * Opt-in bidirectional synchronization engine for Dozync Android.
 *
 * Safety & privacy invariants:
 * 1. Offline-first: never blocks local Room writes, alarms, snoozes, or photo/location gates.
 * 2. Local-by-default privacy: GPS, saved places, and SMS contacts are never transmitted.
 *    Only explicitly opted-in, resized dose-photo thumbnails can be uploaded.
 *    Other sensitive scopes also require explicit consent.
 * 3. Zero notification/SMS replay: pulled history updates Room directly and only requests future
 *    alarm rescheduling when active medicines or future PENDING entries changed.
 * 4. Never logs medication names, dosages, notes, allergies, contacts, or auth tokens.
 */
object DozyncSyncManager {
    private val syncMutex = Mutex()
    private val localDateTimeFormatter: DateTimeFormatter =
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm", Locale.US)

    fun getStatusSnapshot(context: Context, outbox: DozyncSyncOutboxStore = DozyncSyncOutboxStore.getInstance(context)): SyncStatusSnapshot {
        return SyncStatusSnapshot(
            enabled = DozyncSyncPreferences.isEnabled(context),
            serverBaseUrl = DozyncSyncPreferences.getServerBaseUrl(context),
            deviceId = DozyncSyncPreferences.getOrCreateDeviceId(context),
            state = DozyncSyncPreferences.getSyncState(context),
            lastCursor = DozyncSyncPreferences.getLastCursor(context),
            lastSyncedAtIso = DozyncSyncPreferences.getLastSyncedAt(context),
            pendingOutboxCount = outbox.pendingCount(),
            lastError = DozyncSyncPreferences.getLastError(context),
            consent = DozyncSyncPreferences.getConsentConfig(context)
        )
    }

    fun enqueueProfileUpsert(
        context: Context,
        user: User,
        outbox: DozyncSyncOutboxStore = DozyncSyncOutboxStore.getInstance(context),
        clientUpdatedAtIso: String = Instant.now().toString()
    ) {
        if (!DozyncSyncPreferences.syncsProfile(context, user.userId)) return
        val consent = DozyncSyncPreferences.getConsentConfig(context)
        outbox.enqueue(
            SyncOutboxItem(
                idempotencyKey = "prof_${user.userId}_${UUID.randomUUID()}",
                entityType = SyncEntityType.PROFILE,
                entityId = user.userId,
                operation = SyncOperationType.UPSERT,
                payloadJson = serializeProfile(user, consent).toString(),
                clientUpdatedAtIso = clientUpdatedAtIso,
                baseRevision = DozyncSyncPreferences.getLastCursor(context)
            )
        )
        runCatching { DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context) }
    }

    fun enqueueProfileDelete(
        context: Context,
        userId: String,
        outbox: DozyncSyncOutboxStore = DozyncSyncOutboxStore.getInstance(context),
        clientUpdatedAtIso: String = Instant.now().toString()
    ) {
        if (!DozyncSyncPreferences.syncsProfile(context, userId)) return
        outbox.enqueue(
            SyncOutboxItem(
                idempotencyKey = "prof_del_${userId}_${UUID.randomUUID()}",
                entityType = SyncEntityType.PROFILE,
                entityId = userId,
                operation = SyncOperationType.DELETE,
                payloadJson = null,
                clientUpdatedAtIso = clientUpdatedAtIso,
                baseRevision = DozyncSyncPreferences.getLastCursor(context)
            )
        )
        runCatching { DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context) }
    }

    @RequiresApi(Build.VERSION_CODES.O)
    fun enqueueMedicineUpsert(
        context: Context,
        medicine: Medicine,
        outbox: DozyncSyncOutboxStore = DozyncSyncOutboxStore.getInstance(context),
        clientUpdatedAtIso: String = Instant.now().toString()
    ) {
        if (!DozyncSyncPreferences.syncsProfile(context, medicine.userId)) return
        outbox.enqueue(
            SyncOutboxItem(
                idempotencyKey = "med_${medicine.medicineId}_${UUID.randomUUID()}",
                entityType = SyncEntityType.MEDICINE,
                entityId = medicine.medicineId,
                operation = SyncOperationType.UPSERT,
                payloadJson = serializeMedicine(medicine).toString(),
                clientUpdatedAtIso = clientUpdatedAtIso,
                baseRevision = DozyncSyncPreferences.getLastCursor(context)
            )
        )
        runCatching { DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context) }
    }

    fun enqueueMedicineDelete(
        context: Context,
        medicineId: String,
        profileId: String,
        outbox: DozyncSyncOutboxStore = DozyncSyncOutboxStore.getInstance(context),
        clientUpdatedAtIso: String = Instant.now().toString()
    ) {
        if (!DozyncSyncPreferences.syncsProfile(context, profileId)) return
        outbox.enqueue(
            SyncOutboxItem(
                idempotencyKey = "med_del_${medicineId}_${UUID.randomUUID()}",
                entityType = SyncEntityType.MEDICINE,
                entityId = medicineId,
                operation = SyncOperationType.DELETE,
                payloadJson = null,
                clientUpdatedAtIso = clientUpdatedAtIso,
                baseRevision = DozyncSyncPreferences.getLastCursor(context)
            )
        )
        runCatching { DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context) }
    }

    @RequiresApi(Build.VERSION_CODES.O)
    fun enqueueScheduleEntryUpsert(
        context: Context,
        entry: ScheduleEntry,
        verificationSource: SyncVerificationSource = SyncVerificationSource.LOCAL_DEVICE_UNVERIFIED,
        isUndo: Boolean = false,
        outbox: DozyncSyncOutboxStore = DozyncSyncOutboxStore.getInstance(context),
        clientUpdatedAtIso: String = Instant.now().toString()
    ) {
        if (!DozyncSyncPreferences.syncsProfile(context, entry.userId)) return
        val consent = DozyncSyncPreferences.getConsentConfig(context)
        val effectiveVerification = if (consent.syncVerificationBadges) {
            verificationSource
        } else {
            SyncVerificationSource.LOCAL_DEVICE_UNVERIFIED
        }
        outbox.enqueue(
            SyncOutboxItem(
                idempotencyKey = "sch_${entry.entryId}_${UUID.randomUUID()}",
                entityType = SyncEntityType.SCHEDULE_ENTRY,
                entityId = entry.entryId,
                operation = SyncOperationType.UPSERT,
                payloadJson = serializeScheduleEntry(entry, effectiveVerification, isUndo).toString(),
                clientUpdatedAtIso = clientUpdatedAtIso,
                baseRevision = DozyncSyncPreferences.getLastCursor(context)
            )
        )
        runCatching { DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context) }
    }

    /**
     * Safe First Sync: queues existing local offline profiles, medicines, and dose entries
     * with deterministic stable IDs without wiping any local data.
     */
    @RequiresApi(Build.VERSION_CODES.O)
    suspend fun enqueueSafeFirstSync(
        context: Context,
        database: DosezyDatabase,
        outbox: DozyncSyncOutboxStore = DozyncSyncOutboxStore.getInstance(context)
    ) = withContext(Dispatchers.IO) {
        if (!DozyncSyncPreferences.isEnabled(context)) return@withContext
        val nowIso = Instant.now().toString()
        val consent = DozyncSyncPreferences.getConsentConfig(context)
        val users = database.userDao().getAllUsersDirect()

        for (user in users) {
            outbox.enqueue(
                SyncOutboxItem(
                    idempotencyKey = "first_prof_${user.userId}",
                    entityType = SyncEntityType.PROFILE,
                    entityId = user.userId,
                    operation = SyncOperationType.UPSERT,
                    payloadJson = serializeProfile(user, consent).toString(),
                    clientUpdatedAtIso = nowIso,
                    baseRevision = 0
                )
            )
            val medicines = database.medicineDao().getMedicinesByUserDirect(user.userId)
            for (med in medicines) {
                outbox.enqueue(
                    SyncOutboxItem(
                        idempotencyKey = "first_med_${med.medicineId}",
                        entityType = SyncEntityType.MEDICINE,
                        entityId = med.medicineId,
                        operation = SyncOperationType.UPSERT,
                        payloadJson = serializeMedicine(med).toString(),
                        clientUpdatedAtIso = nowIso,
                        baseRevision = 0
                    )
                )
            }
            val schedules = database.scheduleDao().getAllScheduleEntries(user.userId)
            for (entry in schedules) {
                outbox.enqueue(
                    SyncOutboxItem(
                        idempotencyKey = "first_sch_${entry.entryId}",
                        entityType = SyncEntityType.SCHEDULE_ENTRY,
                        entityId = entry.entryId,
                        operation = SyncOperationType.UPSERT,
                        payloadJson = serializeScheduleEntry(
                            entry,
                            SyncVerificationSource.LOCAL_DEVICE_UNVERIFIED,
                            isUndo = false
                        ).toString(),
                        clientUpdatedAtIso = nowIso,
                        baseRevision = 0
                    )
                )
            }
        }
    }

    /**
     * Authenticates an opt-in Android device against POST /api/v1/auth/login and stores the
     * per-device bearer token in excluded local SharedPreferences.
     */
    suspend fun signInAndEnable(
        context: Context,
        serverBaseUrl: String,
        email: String,
        password: String,
        deviceName: String,
        transport: SyncTransport = HttpSyncTransport()
    ): Result<String> = withContext(Dispatchers.IO) {
        val baseUrl = serverBaseUrl.trim().trimEnd('/')
        val origin = runCatching { URI(baseUrl) }.getOrNull()
        if (origin == null || origin.host == null || origin.userInfo != null || origin.rawPath.isNotEmpty() ||
            origin.rawQuery != null || origin.rawFragment != null ||
            (origin.scheme != "https" && !(BuildConfig.DEBUG && origin.scheme == "http" && origin.host == "10.0.2.2"))) {
            return@withContext Result.failure(IllegalArgumentException("Enter the HTTPS origin of your Dozync portal."))
        }
        val deviceId = DozyncSyncPreferences.getOrCreateDeviceId(context)
        val body = JSONObject()
            .put("email", email.trim().lowercase(Locale.US))
            .put("password", password)
            .put("deviceId", deviceId)
            .put("deviceName", deviceName.ifBlank { "Android Device" })
            .put("platform", "ANDROID")
            .toString()

        return@withContext runCatching {
            val response = transport.postJson("$baseUrl/api/v1/auth/login", null, body)
            if (response.statusCode !in 200..299) {
                val msg = runCatching { JSONObject(response.body).optString("message") }
                    .getOrNull()
                    ?.takeIf { it.isNotBlank() }
                    ?: "Authentication failed (HTTP ${response.statusCode})"
                throw IllegalStateException(msg)
            }
            val parsed = JSONObject(response.body)
            val token = parsed.getString("deviceToken")
            val resolvedDeviceId = parsed.optString("deviceId", deviceId)
            DozyncSyncPreferences.configureAccount(context, baseUrl, token, resolvedDeviceId, restrictToWebProfiles = true)
            resolvedDeviceId
        }
    }

    /**
     * Runs one atomic push+pull reconciliation cycle against POST /api/v1/sync.
     * Invokes [onFutureScheduleChanged] ONLY when future PENDING alarms need refreshing;
     * NEVER replays historical notifications, alarms, or carrier SMS.
     */
    @RequiresApi(Build.VERSION_CODES.O)
    suspend fun reconcileNow(
        context: Context,
        database: DosezyDatabase,
        outbox: DozyncSyncOutboxStore = DozyncSyncOutboxStore.getInstance(context),
        transport: SyncTransport = HttpSyncTransport(),
        nowMs: Long = System.currentTimeMillis(),
        refreshFromWeb: Boolean = false,
        onFutureScheduleChanged: suspend (Set<String>) -> Unit = {}
    ): SyncCycleResult = syncMutex.withLock {
        withContext(Dispatchers.IO) {
            if (!DozyncSyncPreferences.isEnabled(context)) {
                return@withContext SyncCycleResult(state = SyncState.OFFLINE_ONLY)
            }
            val baseUrl = DozyncSyncPreferences.getServerBaseUrl(context)
            val token = DozyncSyncPreferences.getDeviceToken(context)
            if (baseUrl.isBlank() || token.isNullOrBlank()) {
                DozyncSyncPreferences.updateSyncOutcome(
                    context,
                    SyncState.AUTH_REQUIRED,
                    errorSummary = "Device token missing; please sign in again."
                )
                return@withContext SyncCycleResult(
                    state = SyncState.AUTH_REQUIRED,
                    errorSummary = "Device token missing"
                )
            }

            DozyncSyncPreferences.updateSyncOutcome(context, SyncState.SYNCING)

            if (refreshFromWeb && outbox.pendingCount() > 0) {
                val message = "Sync pending device changes before reloading web profiles."
                DozyncSyncPreferences.updateSyncOutcome(context, SyncState.RETRY_SCHEDULED, errorSummary = message)
                return@withContext SyncCycleResult(state = SyncState.RETRY_SCHEDULED, errorSummary = message)
            }
            val isFirstSync = refreshFromWeb || !DozyncSyncPreferences.isFirstSyncCompleted(context)
            val sinceCursor = if (isFirstSync) 0 else DozyncSyncPreferences.getLastCursor(context)
            val deviceId = DozyncSyncPreferences.getOrCreateDeviceId(context)
            val dueItems = if (refreshFromWeb) emptyList() else outbox.getDueItems(nowMs = nowMs, limit = 250)

            val mutationsArray = JSONArray()
            for (item in dueItems) {
                val obj = JSONObject()
                    .put("idempotencyKey", item.idempotencyKey)
                    .put("entityType", item.entityType.name)
                    .put("entityId", item.entityId)
                    .put("operation", item.operation.name)
                    .put("clientUpdatedAt", item.clientUpdatedAtIso)
                if (item.baseRevision != null) obj.put("baseRevision", item.baseRevision)
                if (!item.payloadJson.isNullOrBlank()) {
                    obj.put("payload", JSONObject(item.payloadJson))
                }
                mutationsArray.put(obj)
            }

            val requestJson = JSONObject()
                .put("deviceId", deviceId)
                .put("sinceCursor", sinceCursor)
                .put("isFirstSync", isFirstSync)
                .put("timezoneId", ZoneId.systemDefault().id)
                .put("mutations", mutationsArray)
                .toString()

            val response = try {
                transport.postJson("$baseUrl/api/v1/sync", token, requestJson)
            } catch (e: Exception) {
                val summary = "Network unavailable (${e.javaClass.simpleName})"
                outbox.recordRetryFailure(dueItems.map { it.idempotencyKey }, summary, nowMs)
                DozyncSyncPreferences.updateSyncOutcome(
                    context,
                    SyncState.RETRY_SCHEDULED,
                    errorSummary = summary
                )
                return@withContext SyncCycleResult(state = SyncState.RETRY_SCHEDULED, errorSummary = summary)
            }

            if (response.statusCode == 401 || response.statusCode == 403) {
                DozyncSyncPreferences.updateSyncOutcome(
                    context,
                    SyncState.AUTH_REQUIRED,
                    errorSummary = "Device token expired or revoked."
                )
                return@withContext SyncCycleResult(
                    state = SyncState.AUTH_REQUIRED,
                    errorSummary = "Device token expired or revoked."
                )
            }

            if (response.statusCode !in 200..299) {
                val summary = "Sync rejected (HTTP ${response.statusCode})"
                outbox.recordRetryFailure(dueItems.map { it.idempotencyKey }, summary, nowMs)
                DozyncSyncPreferences.updateSyncOutcome(
                    context,
                    SyncState.RETRY_SCHEDULED,
                    errorSummary = summary
                )
                return@withContext SyncCycleResult(state = SyncState.RETRY_SCHEDULED, errorSummary = summary)
            }

            val json = JSONObject(response.body)
            val acks = json.optJSONArray("acknowledgements") ?: JSONArray()
            val ackedKeys = mutableListOf<String>()
            for (i in 0 until acks.length()) {
                val ack = acks.getJSONObject(i)
                val status = ack.optString("status")
                if (status != "REJECTED") {
                    ackedKeys.add(ack.getString("idempotencyKey"))
                }
            }

            val stats = json.optJSONObject("stats") ?: JSONObject()
            val deltas = json.optJSONObject("deltas") ?: JSONObject()
            val profilesArr = deltas.optJSONArray("profiles") ?: JSONArray()
            val medsArr = deltas.optJSONArray("medicines") ?: JSONArray()
            val schedulesArr = deltas.optJSONArray("scheduleEntries") ?: JSONArray()

            val affectedUsersForFutureAlarms = mutableSetOf<String>()
            val nowLocal = LocalDateTime.now()
            val webProfileIds = mutableListOf<String>()
            val removedProfileIds = mutableSetOf<String>()

            database.withTransaction {
                // 1. Apply remote profiles
                for (i in 0 until profilesArr.length()) {
                    val p = profilesArr.getJSONObject(i)
                    val userId = p.getString("profileId")
                    val deletedAt = p.optString("deletedAt", "")
                    if (deletedAt.isNotBlank() && deletedAt != "null") {
                        removedProfileIds.add(userId)
                        val existing = database.userDao().getUserByIdDirect(userId)
                        if (existing != null) database.userDao().deleteUser(existing)
                    } else {
                        val existing = database.userDao().getUserByIdDirect(userId)
                        val merged = deserializeProfile(p, existing)
                        webProfileIds.add(userId)
                        if (existing == null) {
                            database.userDao().insertUser(merged)
                        } else {
                            database.userDao().updateUser(merged)
                        }
                    }
                }

                // 2. Apply remote medicines
                for (i in 0 until medsArr.length()) {
                    val m = medsArr.getJSONObject(i)
                    val medId = m.getString("medicineId")
                    val userId = m.getString("profileId")
                    val deletedAt = m.optString("deletedAt", "")
                    if (deletedAt.isNotBlank() && deletedAt != "null") {
                        val existing = database.medicineDao().getMedicineByIdDirect(medId)
                        if (existing != null) {
                            database.medicineDao().deleteMedicine(existing)
                            affectedUsersForFutureAlarms.add(userId)
                        }
                    } else {
                        val existing = database.medicineDao().getMedicineByIdDirect(medId)
                        val merged = deserializeMedicine(m, existing)
                        if (existing == null) {
                            database.medicineDao().insertMedicine(merged)
                        } else {
                            database.medicineDao().updateMedicine(merged)
                        }
                        affectedUsersForFutureAlarms.add(userId)
                    }
                }

                // 3. Apply remote schedule entries (NEVER replay notifications/SMS for historical or terminal items)
                for (i in 0 until schedulesArr.length()) {
                    val s = schedulesArr.getJSONObject(i)
                    val entryId = s.getString("entryId")
                    val userId = s.getString("profileId")
                    val deletedAt = s.optString("deletedAt", "")
                    if (deletedAt.isNotBlank() && deletedAt != "null") {
                        val existing = database.scheduleDao().getScheduleEntryById(entryId)
                        if (existing != null) {
                            database.scheduleDao().deleteScheduleEntry(entryId)
                            if (existing.scheduledDateTime.isAfter(nowLocal)) {
                                affectedUsersForFutureAlarms.add(userId)
                            }
                        }
                    } else {
                        val entry = deserializeScheduleEntry(s)
                        database.scheduleDao().insertScheduleEntry(entry)
                        if (entry.status == MedicationStatus.PENDING && entry.scheduledDateTime.isAfter(nowLocal)) {
                            affectedUsersForFutureAlarms.add(userId)
                        }
                    }
                }
            }

            outbox.markAcknowledged(ackedKeys)
            val nextCursor = json.optInt("nextCursor", sinceCursor)
            val serverTs = json.optString("serverTimestamp", Instant.now().toString())
            val conflictCount = stats.optInt("conflictCount", 0)
            val finalState = if (conflictCount > 0) SyncState.SYNCED_WITH_CONFLICTS else SyncState.SYNCED

            DozyncSyncPreferences.updateSyncOutcome(
                context = context,
                state = finalState,
                nextCursor = nextCursor,
                syncedAtIso = serverTs,
                errorSummary = null,
                markFirstSyncCompleted = true,
                webProfileIds = if (refreshFromWeb) webProfileIds.toSet() else {
                    DozyncSyncPreferences.webProfiles(context)?.let { (it + webProfileIds) - removedProfileIds }
                }
            )

            if (affectedUsersForFutureAlarms.isNotEmpty()) {
                onFutureScheduleChanged(affectedUsersForFutureAlarms)
            }

            // Photo uploads are optional and must never invalidate dose synchronization.
            val retryPhotos = !refreshFromWeb && runCatching { DosePhotoSync.sync(context, database) }.getOrDefault(false)
            if (retryPhotos) DozyncAutoSyncScheduler.scheduleSyncOnReconnect(context, 60_000L)

            SyncCycleResult(
                state = finalState,
                pushedCount = stats.optInt("appliedCount", 0),
                duplicateCount = stats.optInt("duplicateCount", 0),
                conflictCount = conflictCount,
                pulledProfiles = profilesArr.length(),
                pulledMedicines = medsArr.length(),
                pulledSchedules = schedulesArr.length(),
                nextCursor = nextCursor,
                webProfileIds = webProfileIds,
                shouldRefreshFutureAlarms = affectedUsersForFutureAlarms.isNotEmpty()
            )
        }
    }

    internal fun serializeProfile(user: User, consent: SyncConsentConfig): JSONObject {
        return JSONObject()
            .put("profileId", user.userId)
            .put("fullName", user.fullName)
            .put("age", user.age)
            .put("gender", user.gender.name)
            // Privacy-by-default: omit phone number, allergies, medicalConditions unless explicitly consented
            .put("contactNumber", if (consent.syncContactDetails) user.contactNumber else JSONObject.NULL)
            .put("isCurrentUser", user.isCurrentUser)
            .put("theme", user.theme.name)
            .put("timeFormat", user.timeFormat.name)
            .put("language", user.language.name)
            .put("considerLateAfter", user.lateAfterMinutes)
            .put("considerMissedAfter", user.missedAfterMinutes)
            .put("snoozeDuration", user.snoozeDuration)
            .put("allergies", if (consent.syncClinicalProfileNotes) (user.allergies ?: JSONObject.NULL) else JSONObject.NULL)
            .put("medicalConditions", if (consent.syncClinicalProfileNotes) (user.medicalConditions ?: JSONObject.NULL) else JSONObject.NULL)
            .put("naggingRemindersEnabled", user.naggingRemindersEnabled)
            .put("naggingIntervalMinutes", user.naggingIntervalMinutes)
            .put("naggingMaxRepeats", user.naggingMaxRepeats)
            .put("alarmSound", user.alarmSound.name)
            .put("alarmDurationSeconds", user.alarmDurationSeconds)
            .put("allowDoseSkipping", user.allowDoseSkipping)
            .put("allowCustomDoseTime", user.allowCustomDoseTime)
            .put("hideAddMedicineNavButton", user.hideAddMedicineNavButton)
            .put("allowDoseUndo", user.allowDoseUndo)
            .put("allowDoseNotes", user.allowDoseNotes)
            .put("promptDoseNotes", user.promptDoseNotes)
            .put("slideActionsEnabled", user.slideActionsEnabled)
            .put("timelineModeEnabled", user.timelineModeEnabled)
            .put("thickerCalendarDayHighlight", user.thickerCalendarDayHighlight)
            .put("intakeSafeguardEnabled", user.intakeSafeguardEnabled)
            .put("intakeCountdownSeconds", user.intakeCountdownSeconds)
            .put("lockscreenDetailsEnabled", user.lockscreenDetailsEnabled)
            .put("customSnoozePopupEnabled", user.customSnoozePopupEnabled)
            .put("reminderType", user.reminderType.name)
            .put("slotRollupEnabled", user.slotRollupEnabled)
    }

    @RequiresApi(Build.VERSION_CODES.O)
    internal fun serializeMedicine(med: Medicine): JSONObject {
        val freq = JSONObject()
            .put("pattern", med.frequency.pattern.name)
            .put("daysPerWeek", med.frequency.daysPerWeek ?: JSONObject.NULL)
            .put("daysPerMonth", med.frequency.daysPerMonth ?: JSONObject.NULL)
            .put("selectedDaysOfWeek", med.frequency.selectedDaysOfWeek?.let { JSONArray(it) } ?: JSONObject.NULL)
            .put("selectedDaysOfMonth", med.frequency.selectedDaysOfMonth?.let { JSONArray(it) } ?: JSONObject.NULL)
            .put("intervalHours", med.frequency.intervalHours ?: JSONObject.NULL)
            .put("intervalDays", med.frequency.intervalDays ?: JSONObject.NULL)
            .put("intervalWeeks", med.frequency.intervalWeeks ?: JSONObject.NULL)
            .put("isRollingInterval", med.frequency.isRollingInterval)
            .put("cycleActiveDays", med.frequency.cycleActiveDays ?: JSONObject.NULL)
            .put("cycleRestDays", med.frequency.cycleRestDays ?: JSONObject.NULL)
            .put("asNeededIntervalHours", med.frequency.asNeededIntervalHours ?: JSONObject.NULL)
            .put("asNeededNotifyEligible", med.frequency.asNeededNotifyEligible)

        val timesArr = JSONArray()
        med.scheduledTimes.forEach { t ->
            timesArr.put(String.format(Locale.US, "%02d:%02d", t.hour, t.minute))
        }

        val customDosagesObj = med.customDosages?.let { map ->
            JSONObject().apply { map.forEach { (k, v) -> put(k, v) } }
        }

        return JSONObject()
            .put("medicineId", med.medicineId)
            .put("profileId", med.userId)
            .put("medicationName", med.medicationName)
            .put("dosage", med.dosage)
            .put("dosageUnit", med.dosageUnit.name)
            .put("timesPerDay", med.timesPerDay)
            .put("frequency", freq)
            .put("scheduledTimes", timesArr)
            .put("currentStock", med.currentStock ?: JSONObject.NULL)
            .put("refillThreshold", med.refillThreshold ?: JSONObject.NULL)
            .put("autoDeductOnTake", med.autoDeductOnTake)
            .put("notes", med.notes ?: JSONObject.NULL)
            .put("pillShape", med.pillShape.name)
            .put("pillColor", med.pillColor)
            .put("startDate", med.startDate?.toString() ?: JSONObject.NULL)
            .put("endDate", med.endDate?.toString() ?: JSONObject.NULL)
            .put("durationDays", med.durationDays ?: JSONObject.NULL)
            .put("isArchived", med.isArchived)
            .put("customDosages", customDosagesObj ?: JSONObject.NULL)
            .put("reminderType", med.reminderType?.name ?: JSONObject.NULL)
            .put("sortOrder", 0)
    }

    @RequiresApi(Build.VERSION_CODES.O)
    internal fun serializeScheduleEntry(
        entry: ScheduleEntry,
        verificationSource: SyncVerificationSource,
        isUndo: Boolean
    ): JSONObject {
        val zone = ZoneId.systemDefault()
        val takenAtUtc = entry.takenAt?.atZone(zone)?.toInstant()?.toString()
        val takenAtLocal = entry.takenAt?.format(localDateTimeFormatter)
        return JSONObject()
            .put("entryId", entry.entryId)
            .put("profileId", entry.userId)
            .put("medicineId", entry.medicineId)
            .put("scheduledLocalDateTime", entry.scheduledDateTime.format(localDateTimeFormatter))
            .put("timezoneId", zone.id)
            .put("status", entry.status.name)
            .put("takenAtUtc", takenAtUtc ?: JSONObject.NULL)
            .put("takenAtLocal", takenAtLocal ?: JSONObject.NULL)
            .put("skipReason", entry.skipReason ?: JSONObject.NULL)
            .put("dosage", entry.dosage ?: JSONObject.NULL)
            .put("doseNotes", entry.doseNotes ?: JSONObject.NULL)
            .put("origin", "ANDROID_LOCAL")
            .put("verificationSource", verificationSource.name)
            .put("isUndo", isUndo)
    }

    private fun deserializeProfile(obj: JSONObject, existing: User?): User {
        return User(
            userId = obj.getString("profileId"),
            profilePicPath = existing?.profilePicPath,
            fullName = obj.optString("fullName", existing?.fullName ?: "Profile"),
            age = obj.optInt("age", existing?.age ?: 30),
            gender = runCatching { Gender.valueOf(obj.optString("gender", "DO_NOT_SPECIFY")) }.getOrDefault(Gender.DO_NOT_SPECIFY),
            // Preserve local contact number if server omitted it due to privacy consent
            contactNumber = obj.optNullableString("contactNumber") ?: existing?.contactNumber ?: "",
            isCurrentUser = existing?.isCurrentUser ?: false,
            theme = runCatching { Theme.valueOf(obj.optString("theme", "SYSTEM")) }.getOrDefault(Theme.SYSTEM),
            timeFormat = runCatching { TimeFormat.valueOf(obj.optString("timeFormat", "SYSTEM")) }.getOrDefault(TimeFormat.SYSTEM),
            language = runCatching { Language.valueOf(obj.optString("language", "SYSTEM")) }.getOrDefault(Language.SYSTEM),
            considerLateAfter = obj.optInt("considerLateAfter", existing?.considerLateAfter ?: 180),
            considerMissedAfter = obj.optInt("considerMissedAfter", existing?.considerMissedAfter ?: 360),
            snoozeDuration = obj.optInt("snoozeDuration", existing?.snoozeDuration ?: 10),
            allergies = obj.optNullableString("allergies") ?: existing?.allergies,
            medicalConditions = obj.optNullableString("medicalConditions") ?: existing?.medicalConditions,
            naggingRemindersEnabled = obj.optBoolean("naggingRemindersEnabled", existing?.naggingRemindersEnabled ?: false),
            naggingIntervalMinutes = obj.optInt("naggingIntervalMinutes", existing?.naggingIntervalMinutes ?: 5),
            naggingMaxRepeats = obj.optInt("naggingMaxRepeats", existing?.naggingMaxRepeats ?: 3),
            alarmSound = runCatching { AlarmSound.valueOf(obj.optString("alarmSound", "SYSTEM_DEFAULT")) }.getOrDefault(existing?.alarmSound ?: AlarmSound.SYSTEM_DEFAULT),
            customAlarmSoundPath = existing?.customAlarmSoundPath,
            customAlarmSoundTitle = existing?.customAlarmSoundTitle,
            alarmDurationSeconds = obj.optInt("alarmDurationSeconds", existing?.alarmDurationSeconds ?: 0),
            allowDoseSkipping = obj.optBoolean("allowDoseSkipping", existing?.allowDoseSkipping ?: false),
            allowCustomDoseTime = obj.optBoolean("allowCustomDoseTime", existing?.allowCustomDoseTime ?: false),
            hideAddMedicineNavButton = obj.optBoolean("hideAddMedicineNavButton", existing?.hideAddMedicineNavButton ?: false),
            allowDoseUndo = obj.optBoolean("allowDoseUndo", existing?.allowDoseUndo ?: false),
            allowDoseNotes = obj.optBoolean("allowDoseNotes", existing?.allowDoseNotes ?: false),
            promptDoseNotes = obj.optBoolean("promptDoseNotes", existing?.promptDoseNotes ?: false),
            slideActionsEnabled = obj.optBoolean("slideActionsEnabled", existing?.slideActionsEnabled ?: true),
            timelineModeEnabled = obj.optBoolean("timelineModeEnabled", existing?.timelineModeEnabled ?: false),
            thickerCalendarDayHighlight = obj.optBoolean("thickerCalendarDayHighlight", existing?.thickerCalendarDayHighlight ?: false),
            intakeSafeguardEnabled = obj.optBoolean("intakeSafeguardEnabled", existing?.intakeSafeguardEnabled ?: false),
            intakeCountdownSeconds = obj.optInt("intakeCountdownSeconds", existing?.intakeCountdownSeconds ?: 120),
            lockscreenDetailsEnabled = obj.optBoolean("lockscreenDetailsEnabled", existing?.lockscreenDetailsEnabled ?: true),
            customSnoozePopupEnabled = obj.optBoolean("customSnoozePopupEnabled", existing?.customSnoozePopupEnabled ?: false),
            reminderType = runCatching { ReminderType.valueOf(obj.optString("reminderType", "ALARM")) }.getOrDefault(ReminderType.ALARM),
            slotRollupEnabled = obj.optBoolean("slotRollupEnabled", existing?.slotRollupEnabled ?: false)
        )
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private fun deserializeMedicine(obj: JSONObject, existing: Medicine?): Medicine {
        val freqObj = obj.getJSONObject("frequency")
        val frequency = Frequency(
            pattern = runCatching { FrequencyPattern.valueOf(freqObj.getString("pattern")) }.getOrDefault(FrequencyPattern.DAILY),
            daysPerWeek = freqObj.optNullableInt("daysPerWeek"),
            daysPerMonth = freqObj.optNullableInt("daysPerMonth"),
            selectedDaysOfWeek = freqObj.optIntList("selectedDaysOfWeek"),
            selectedDaysOfMonth = freqObj.optIntList("selectedDaysOfMonth"),
            intervalHours = freqObj.optNullableInt("intervalHours"),
            intervalDays = freqObj.optNullableInt("intervalDays"),
            intervalWeeks = freqObj.optNullableInt("intervalWeeks"),
            isRollingInterval = freqObj.optBoolean("isRollingInterval", false),
            cycleActiveDays = freqObj.optNullableInt("cycleActiveDays"),
            cycleRestDays = freqObj.optNullableInt("cycleRestDays"),
            asNeededIntervalHours = freqObj.optNullableInt("asNeededIntervalHours"),
            asNeededNotifyEligible = freqObj.optBoolean("asNeededNotifyEligible", true)
        )

        val timesArr = obj.optJSONArray("scheduledTimes") ?: JSONArray()
        val times = buildList {
            for (i in 0 until timesArr.length()) {
                runCatching { LocalTime.parse(timesArr.getString(i)) }.getOrNull()?.let { add(it) }
            }
        }

        val customDosages = obj.optJSONObject("customDosages")?.let { mapObj ->
            buildMap {
                val keys = mapObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    put(k, mapObj.getDouble(k))
                }
            }
        }

        return Medicine(
            medicineId = obj.getString("medicineId"),
            userId = obj.getString("profileId"),
            medicationName = obj.getString("medicationName"),
            dosage = obj.getDouble("dosage"),
            dosageUnit = runCatching { DosageUnit.valueOf(obj.getString("dosageUnit")) }.getOrDefault(DosageUnit.TABLET),
            timesPerDay = obj.optInt("timesPerDay", times.size),
            frequency = frequency,
            scheduledTimes = times,
            imageUri = existing?.imageUri,
            currentStock = obj.optNullableDouble("currentStock"),
            refillThreshold = obj.optNullableDouble("refillThreshold"),
            autoDeductOnTake = obj.optBoolean("autoDeductOnTake", true),
            notes = obj.optNullableString("notes"),
            pillShape = runCatching { PillShape.valueOf(obj.optString("pillShape", "ROUND")) }.getOrDefault(PillShape.ROUND),
            pillColor = obj.optString("pillColor", "#6339B5"),
            startDate = obj.optNullableString("startDate")?.let { runCatching { LocalDate.parse(it) }.getOrNull() },
            endDate = obj.optNullableString("endDate")?.let { runCatching { LocalDate.parse(it) }.getOrNull() },
            durationDays = obj.optNullableInt("durationDays"),
            isArchived = obj.optBoolean("isArchived", false),
            customDosages = customDosages,
            reminderType = obj.optNullableString("reminderType")?.let { runCatching { ReminderType.valueOf(it) }.getOrNull() }
        )
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private fun deserializeScheduleEntry(obj: JSONObject): ScheduleEntry {
        val scheduledStr = obj.getString("scheduledLocalDateTime")
        val scheduledDt = LocalDateTime.parse(scheduledStr, localDateTimeFormatter)
        val takenLocal = obj.optNullableString("takenAtLocal")?.let {
            runCatching { LocalDateTime.parse(it, localDateTimeFormatter) }.getOrNull()
        }
        return ScheduleEntry(
            entryId = obj.getString("entryId"),
            userId = obj.getString("profileId"),
            medicineId = obj.getString("medicineId"),
            scheduledDateTime = scheduledDt,
            status = runCatching { MedicationStatus.valueOf(obj.getString("status")) }.getOrDefault(MedicationStatus.PENDING),
            takenAt = takenLocal,
            skipReason = obj.optNullableString("skipReason"),
            dosage = obj.optNullableDouble("dosage"),
            doseNotes = obj.optNullableString("doseNotes")
        )
    }

    private fun JSONObject.optNullableString(key: String): String? {
        if (!has(key) || isNull(key)) return null
        val v = optString(key, "")
        return if (v.isBlank() || v == "null") null else v
    }

    private fun JSONObject.optNullableInt(key: String): Int? =
        if (!has(key) || isNull(key)) null else optInt(key)

    private fun JSONObject.optNullableDouble(key: String): Double? =
        if (!has(key) || isNull(key)) null else optDouble(key)

    private fun JSONObject.optIntList(key: String): List<Int>? {
        val arr = optJSONArray(key) ?: return null
        return List(arr.length()) { idx -> arr.getInt(idx) }
    }
}
