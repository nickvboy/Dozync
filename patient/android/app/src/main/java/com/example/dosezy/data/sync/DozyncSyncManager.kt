package com.example.dosezy.data.sync

import android.content.Context
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.room.withTransaction
import kotlinx.coroutines.CancellationException
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.model.DosageUnit
import com.example.dosezy.data.model.Frequency
import com.example.dosezy.data.model.FrequencyPattern
import com.example.dosezy.data.model.Gender
import com.example.dosezy.data.model.MedicationStatus
import com.example.dosezy.data.model.Medicine
import com.example.dosezy.data.model.PillShape
import com.example.dosezy.data.model.ReminderType
import com.example.dosezy.data.model.ScheduleEntry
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
 * 2. Local-by-default privacy: confirmation photos, GPS coordinates, saved places, and SMS
 *    contacts are never transmitted. Allergies, medical conditions, verification badges, and
 *    contact phone numbers are stripped unless explicitly opted in.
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
            consent = DozyncSyncPreferences.getConsentConfig()
        )
    }

    fun enqueueProfileUpsert(
        context: Context,
        user: User,
        outbox: DozyncSyncOutboxStore = DozyncSyncOutboxStore.getInstance(context),
        clientUpdatedAtIso: String = Instant.now().toString()
    ) {
        val remoteId = DozyncSyncPreferences.remoteProfileId(context, user.userId) ?: return
        if (DozyncSyncPreferences.testToken == null) {
            DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context)
            return
        }
        val consent = DozyncSyncPreferences.getConsentConfig()
        outbox.enqueue(
            SyncOutboxItem(
                idempotencyKey = UUID.randomUUID().toString(),
                entityType = SyncEntityType.PROFILE,
                entityId = remoteId,
                operation = SyncOperationType.UPSERT,
                payloadJson = serializeProfile(user, consent).put("profileId", remoteId).toString(),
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
        val remoteId = DozyncSyncPreferences.remoteProfileId(context, userId) ?: return
        if (DozyncSyncPreferences.testToken == null) {
            DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context)
            return
        }
        outbox.enqueue(
            SyncOutboxItem(
                idempotencyKey = UUID.randomUUID().toString(),
                entityType = SyncEntityType.PROFILE,
                entityId = remoteId,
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
        val remoteId = DozyncSyncPreferences.remoteProfileId(context, medicine.userId) ?: return
        if (DozyncSyncPreferences.testToken == null) {
            DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context)
            return
        }
        outbox.enqueue(
            SyncOutboxItem(
                idempotencyKey = UUID.randomUUID().toString(),
                entityType = SyncEntityType.MEDICINE,
                entityId = medicine.medicineId,
                operation = SyncOperationType.UPSERT,
                payloadJson = serializeMedicine(medicine).put("profileId", remoteId).toString(),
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
        if (DozyncSyncPreferences.remoteProfileId(context, profileId) == null) return
        if (DozyncSyncPreferences.testToken == null) {
            DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context)
            return
        }
        outbox.enqueue(
            SyncOutboxItem(
                idempotencyKey = UUID.randomUUID().toString(),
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
        val remoteId = DozyncSyncPreferences.remoteProfileId(context, entry.userId) ?: return
        if (DozyncSyncPreferences.testToken == null) {
            DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context)
            return
        }
        val consent = DozyncSyncPreferences.getConsentConfig()
        val effectiveVerification = if (consent.syncVerificationBadges) {
            verificationSource
        } else {
            SyncVerificationSource.LOCAL_DEVICE_UNVERIFIED
        }
        outbox.enqueue(
            SyncOutboxItem(
                idempotencyKey = UUID.randomUUID().toString(),
                entityType = SyncEntityType.SCHEDULE_ENTRY,
                entityId = entry.entryId,
                operation = SyncOperationType.UPSERT,
                payloadJson = serializeScheduleEntry(entry, effectiveVerification, isUndo).put("profileId", remoteId).toString(),
                clientUpdatedAtIso = clientUpdatedAtIso,
                baseRevision = DozyncSyncPreferences.getLastCursor(context)
            )
        )
        runCatching { DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context) }
    }

    fun enqueueScheduleEntryDelete(context: Context, entry: ScheduleEntry) {
        if (DozyncSyncPreferences.remoteProfileId(context, entry.userId) == null) return
        DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context)
    }

    /**
     * Safe First Sync: queues existing local offline profiles, medicines, and dose entries
     * with deterministic stable IDs without wiping any local data.
     */
    @RequiresApi(Build.VERSION_CODES.O)
    internal suspend fun enqueueSafeFirstSync(
        context: Context,
        database: DosezyDatabase,
        outbox: DozyncSyncOutboxStore = DozyncSyncOutboxStore.getInstance(context)
    ) = withContext(Dispatchers.IO) {
        if (!DozyncSyncPreferences.isEnabled(context)) return@withContext
        val nowIso = Instant.now().toString()
        val consent = DozyncSyncPreferences.getConsentConfig()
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

    suspend fun signIn(
        context: Context,
        serverBaseUrl: String,
        email: String,
        password: String,
        transport: SyncTransport = HttpSyncTransport()
    ): PortalSession = withContext(Dispatchers.IO) {
        DozyncSyncPreferences.removeLegacyCredential(context)
        val baseUrl = portalOrigin(serverBaseUrl)
        val boundAccount = DozyncSyncPreferences.accountId(context)
        check(boundAccount == null || (baseUrl == DozyncSyncPreferences.getServerBaseUrl(context) &&
            email.trim().equals(DozyncSyncPreferences.email(context), ignoreCase = true))) {
            "This installation has profiles linked to another account. Use a separate Android user or installation."
        }
        val response = transport.postJson("$baseUrl/api/v1/auth/login", null, JSONObject()
            .put("email", email.trim())
            .put("password", password)
            .put("deviceId", DozyncSyncPreferences.getOrCreateDeviceId(context))
            .put("deviceName", "Dozync Android")
            .put("platform", "ANDROID").toString())
        check(response.statusCode in 200..299) {
            when (response.statusCode) {
                400, 401 -> "Check your portal email and password."
                429 -> "Too many attempts. Try again in a minute."
                else -> "Portal sign-in is unavailable."
            }
        }
        val payload = JSONObject(response.body)
        val account = payload.getJSONObject("account")
        val profiles = payload.optJSONArray("profiles") ?: run {
            revokeSession(baseUrl, payload.getString("deviceToken"), transport)
            error("This portal version cannot list patient profiles. Sync is unavailable.")
        }
        val session = PortalSession(baseUrl, account.getString("id"), account.getString("email"),
            List(profiles.length()) { index ->
                val profile = profiles.getJSONObject(index)
                PortalProfile(profile.getString("id"), profile.getString("name"), profile.getInt("age"))
            }, payload.getString("deviceId"), payload.getString("deviceToken"))
        if (boundAccount != null && boundAccount != session.accountId) {
            revokeSession(session.baseUrl, session.token, transport)
            error("This installation is linked to a different portal account.")
        }
        session
    }

    suspend fun createAccount(
        context: Context,
        serverBaseUrl: String,
        displayName: String,
        email: String,
        password: String,
        transport: SyncTransport = HttpSyncTransport()
    ): PortalSession = withContext(Dispatchers.IO) {
        check(DozyncSyncPreferences.accountId(context) == null) {
            "This installation already has a linked account."
        }
        val baseUrl = portalOrigin(serverBaseUrl)
        val result = transport.postJson("$baseUrl/api/v1/auth/register", null, JSONObject()
            .put("displayName", displayName.trim())
            .put("email", email.trim())
            .put("password", password)
            .put("deviceId", DozyncSyncPreferences.getOrCreateDeviceId(context))
            .put("deviceName", "Dozync Android")
            .put("platform", "ANDROID").toString())
        check(result.statusCode == 201) {
            when (result.statusCode) {
                400 -> "Check your name, email, and password."
                409 -> "This email already has a Dozync account. Choose Sign in."
                429 -> "Too many attempts. Try again in a minute."
                else -> "Account creation is unavailable."
            }
        }
        val data = JSONObject(result.body)
        val account = data.getJSONObject("account")
        PortalSession(baseUrl, account.getString("id"), account.getString("email"), emptyList(),
            data.getString("deviceId"), data.getString("deviceToken"))
    }

    @RequiresApi(Build.VERSION_CODES.O)
    suspend fun enableSync(
        context: Context,
        database: DosezyDatabase,
        session: PortalSession,
        localId: String?,
        remoteId: String?,
        newProfile: User? = null
    ) = syncMutex.withLock {
        withContext(Dispatchers.IO) {
            val bound = DozyncSyncPreferences.accountId(context)
            check(bound == null || (bound == session.accountId &&
                DozyncSyncPreferences.getServerBaseUrl(context) == session.baseUrl))
            val links = DozyncSyncPreferences.links(context).toMutableMap()
            check(newProfile == null || (localId == null && remoteId == null))
            if (localId != null || remoteId != null || newProfile != null) {
                val user = newProfile ?: localId?.let { database.userDao().getUserByIdDirect(it) }
                check(localId == null || (user != null && localId !in links))
                val target = remoteId ?: "prof_${UUID.randomUUID()}"
                check(remoteId == null || session.profiles.any { it.id == remoteId })
                val local = localId ?: newProfile?.userId ?: UUID.randomUUID().toString()
                check(target !in links.values && local !in links)
                database.withTransaction {
                    val sqlite = database.openHelper.writableDatabase
                    if (newProfile != null) {
                        val isFirst = database.userDao().getAllUsersDirect().isEmpty()
                        database.userDao().insertUser(newProfile.copy(isCurrentUser = isFirst))
                    }
                    DozyncMutationJournal.link(sqlite, local, target, replace = true)
                    if (user != null) DozyncMutationJournal.seed(sqlite, local, includeProfile = remoteId == null)
                }
                links[local] = target
            }
            check(links.isNotEmpty()) { "Choose a profile to sync." }
            DozyncSyncPreferences.saveSession(context, session, links)
            DozyncAutoSyncScheduler.startMonitoring(context)
            DozyncAutoSyncScheduler.scheduleJournalRecovery(context)
            DozyncAutoSyncScheduler.scheduleSyncOnReconnect(context, minimumLatencyMs = 5_000)
        }
    }

    suspend fun signOut(context: Context, transport: SyncTransport = HttpSyncTransport()): Boolean =
        syncMutex.withLock { withContext(Dispatchers.IO) {
            val token = DozyncSyncPreferences.getDeviceToken(context)
            val url = DozyncSyncPreferences.getServerBaseUrl(context)
            DozyncSyncPreferences.disconnect(context)
            DozyncAutoSyncScheduler.stopMonitoring(context)
            token == null || revokeSession(url, token, transport)
        } }

    suspend fun cancelSignIn(session: PortalSession, transport: SyncTransport = HttpSyncTransport()) =
        withContext(Dispatchers.IO) { revokeSession(session.baseUrl, session.token, transport) }

    private fun revokeSession(url: String, token: String, transport: SyncTransport): Boolean =
        runCatching {
            transport.postJson("$url/api/v1/auth/logout", token, "{}").statusCode.let { it in 200..299 || it == 401 }
        }.getOrDefault(false)

    private suspend fun stageJournal(context: Context, database: DosezyDatabase, outbox: DozyncSyncOutboxStore) {
        if (DozyncSyncPreferences.testToken != null) return
        val sqlite = database.openHelper.writableDatabase
        val links = DozyncSyncPreferences.links(context)
        links.forEach { (local, remote) -> DozyncMutationJournal.link(sqlite, local, remote) }
        val localProfiles = links.entries.associate { it.value to it.key }
        for (change in DozyncMutationJournal.pending(sqlite, links)) {
            val id = change.id
            val payload = if (change.operation == SyncOperationType.DELETE) null else when (change.type) {
                SyncEntityType.PROFILE -> localProfiles[change.remoteProfile]?.let {
                    database.userDao().getUserByIdDirect(it)
                }?.let { serializeProfile(it, DozyncSyncPreferences.getConsentConfig()) }
                SyncEntityType.MEDICINE -> database.medicineDao().getMedicineByIdDirect(id)?.let { serializeMedicine(it) }
                SyncEntityType.SCHEDULE_ENTRY -> database.scheduleDao().getScheduleEntryById(id)?.let {
                    serializeScheduleEntry(it, SyncVerificationSource.LOCAL_DEVICE_UNVERIFIED, change.isUndo)
                }
            }
            check(change.operation == SyncOperationType.DELETE || payload != null) { "A local sync record is unavailable." }
            val entityId = if (change.type == SyncEntityType.PROFILE) change.remoteProfile else id
            outbox.enqueue(SyncOutboxItem(change.key, change.type, entityId, change.operation,
                payload?.put("profileId", change.remoteProfile)?.toString(), change.updatedAt,
                DozyncSyncPreferences.getLastCursor(context)), preserveExisting = true)
            DozyncMutationJournal.removeStaged(sqlite, change.key)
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
        onFutureScheduleChanged: suspend (Set<String>) -> Unit = {}
    ): SyncCycleResult = syncMutex.withLock {
        withContext(Dispatchers.IO) {
            if (!DozyncSyncPreferences.isEnabled(context)) {
                return@withContext SyncCycleResult(state = SyncState.OFFLINE_ONLY)
            }
            val baseUrl = DozyncSyncPreferences.getServerBaseUrl(context)
            val token = DozyncSyncPreferences.getDeviceToken(context)
            val approvedOrigin = DozyncSyncPreferences.testToken != null ||
                runCatching { portalOrigin(baseUrl) == baseUrl }.getOrDefault(false)
            if (!approvedOrigin || token.isNullOrBlank()) {
                DozyncSyncPreferences.updateSyncOutcome(
                    context,
                    SyncState.AUTH_REQUIRED,
                    errorSummary = if (approvedOrigin) "Device token missing; please sign in again."
                        else "The saved portal is unavailable in this build."
                )
                return@withContext SyncCycleResult(
                    state = SyncState.AUTH_REQUIRED,
                    errorSummary = if (approvedOrigin) "Device token missing" else "The saved portal is unavailable in this build."
                )
            }

            DozyncSyncPreferences.updateSyncOutcome(context, SyncState.SYNCING)

            val isFirstSync = !DozyncSyncPreferences.isFirstSyncCompleted(context)
            val sinceCursor = DozyncSyncPreferences.getLastCursor(context)
            val deviceId = DozyncSyncPreferences.getOrCreateDeviceId(context)
            database.withTransaction { stageJournal(context, database, outbox) }
            val dueItems = outbox.getDueItems(nowMs = nowMs, limit = 250)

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
                if (e is CancellationException) throw e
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
            val rejectedKeys = mutableListOf<String>()
            for (i in 0 until acks.length()) {
                val ack = acks.getJSONObject(i)
                val status = ack.optString("status")
                if (status != "REJECTED") {
                    ackedKeys.add(ack.getString("idempotencyKey"))
                } else {
                    rejectedKeys.add(ack.getString("idempotencyKey"))
                }
            }

            val stats = json.optJSONObject("stats") ?: JSONObject()
            val deltas = json.optJSONObject("deltas") ?: JSONObject()
            val profilesArr = deltas.optJSONArray("profiles") ?: JSONArray()
            val medsArr = deltas.optJSONArray("medicines") ?: JSONArray()
            val schedulesArr = deltas.optJSONArray("scheduleEntries") ?: JSONArray()

            val affectedUsersForFutureAlarms = mutableSetOf<String>()
            val nowLocal = LocalDateTime.now()
            val cancelledEntries = mutableListOf<ScheduleEntry>()
            val protectedEntities = database.withTransaction {
                stageJournal(context, database, outbox)
                val pendingEntities = outbox.pendingEntities(ackedKeys.toSet())
                val sqlite = database.openHelper.writableDatabase
                val capture = DozyncSyncPreferences.testToken == null
                if (capture) DozyncMutationJournal.pause(sqlite)
                val localIds = DozyncSyncPreferences.links(context).entries.associate { it.value to it.key }
                fun localId(remoteId: String): String? = localIds[remoteId]
                    ?: remoteId.takeIf { DozyncSyncPreferences.testToken != null }
                // 1. Apply remote profiles
                for (i in 0 until profilesArr.length()) {
                    val p = profilesArr.getJSONObject(i)
                    val userId = localId(p.getString("profileId")) ?: continue
                    if (SyncEntityType.PROFILE to p.getString("profileId") in pendingEntities) continue
                    p.put("profileId", userId)
                    val deletedAt = p.optString("deletedAt", "")
                    if (deletedAt.isNotBlank() && deletedAt != "null") {
                        val existing = database.userDao().getUserByIdDirect(userId)
                        if (existing != null) {
                            cancelledEntries.addAll(database.scheduleDao().getAllScheduleEntries(userId)
                                .filter { it.scheduledDateTime.isAfter(nowLocal) })
                            database.userDao().deleteUser(existing)
                        }
                    } else {
                        val existing = database.userDao().getUserByIdDirect(userId)
                        val merged = deserializeProfile(p, existing)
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
                    val userId = localId(m.getString("profileId")) ?: continue
                    if (SyncEntityType.MEDICINE to medId in pendingEntities ||
                        database.userDao().getUserByIdDirect(userId) == null) continue
                    m.put("profileId", userId)
                    val currentMedicine = database.medicineDao().getMedicineByIdDirect(medId)
                    check(currentMedicine == null || currentMedicine.userId == userId) { "Medicine ID belongs to another local profile." }
                    val deletedAt = m.optString("deletedAt", "")
                    if (deletedAt.isNotBlank() && deletedAt != "null") {
                        if (currentMedicine != null) {
                            // Room cascades hard deletes to dose history. Archive the tombstone locally.
                            database.medicineDao().updateMedicine(currentMedicine.copy(isArchived = true))
                            affectedUsersForFutureAlarms.add(userId)
                        }
                    } else {
                        val merged = deserializeMedicine(m, currentMedicine)
                        if (currentMedicine == null) database.medicineDao().insertMedicine(merged)
                        else database.medicineDao().updateMedicine(merged)
                        if (merged != currentMedicine) affectedUsersForFutureAlarms.add(userId)
                    }
                }

                // 3. Apply remote schedule entries (NEVER replay notifications/SMS for historical or terminal items)
                for (i in 0 until schedulesArr.length()) {
                    val s = schedulesArr.getJSONObject(i)
                    val entryId = s.getString("entryId")
                    val userId = localId(s.getString("profileId")) ?: continue
                    if (SyncEntityType.SCHEDULE_ENTRY to entryId in pendingEntities) continue
                    val medicine = database.medicineDao().getMedicineByIdDirect(s.getString("medicineId"))
                    if (medicine?.userId != userId) continue
                    s.put("profileId", userId)
                    val currentEntry = database.scheduleDao().getScheduleEntryById(entryId)
                    check(currentEntry == null || currentEntry.userId == userId) { "Dose ID belongs to another local profile." }
                    val deletedAt = s.optString("deletedAt", "")
                    if (deletedAt.isNotBlank() && deletedAt != "null") {
                        val existing = database.scheduleDao().getScheduleEntryById(entryId)
                        if (existing != null) {
                            database.scheduleDao().deleteScheduleEntry(entryId)
                            if (existing.scheduledDateTime.isAfter(nowLocal)) {
                                cancelledEntries.add(existing)
                                affectedUsersForFutureAlarms.add(userId)
                            }
                        }
                    } else {
                        val entry = deserializeScheduleEntry(s)
                        database.scheduleDao().insertScheduleEntry(entry)
                        if (entry != currentEntry && entry.scheduledDateTime.isAfter(nowLocal) &&
                            (entry.status == MedicationStatus.PENDING || currentEntry?.status == MedicationStatus.PENDING)) {
                            affectedUsersForFutureAlarms.add(userId)
                        }
                    }
                }
                if (capture) DozyncMutationJournal.resume(sqlite)
                pendingEntities
            }

            val alarmScheduler = com.example.dosezy.notifications.AlarmScheduler(context)
            cancelledEntries.forEach { entry ->
                alarmScheduler.cancelAlarm(entry, rearmSiblings = false)
                alarmScheduler.cancelSlotAlarm(entry.userId, entry.scheduledDateTime)
            }
            outbox.markAcknowledged(ackedKeys)
            val rejection = if (rejectedKeys.isEmpty()) null else "Some local changes were rejected by the portal."
            if (rejection != null) outbox.recordRetryFailure(rejectedKeys, rejection, nowMs)
            val pending = outbox.pendingCount() > 0
            val nextCursor = if (protectedEntities.isEmpty() && !pending) json.optInt("nextCursor", sinceCursor) else sinceCursor
            val serverTs = json.optString("serverTimestamp", Instant.now().toString())
            val conflictCount = stats.optInt("conflictCount", 0)
            val finalState = when {
                pending -> SyncState.RETRY_SCHEDULED
                conflictCount > 0 -> SyncState.SYNCED_WITH_CONFLICTS
                else -> SyncState.SYNCED
            }

            DozyncSyncPreferences.updateSyncOutcome(
                context = context,
                state = finalState,
                nextCursor = nextCursor,
                syncedAtIso = serverTs,
                errorSummary = rejection,
                markFirstSyncCompleted = !pending
            )

            if (affectedUsersForFutureAlarms.isNotEmpty()) {
                onFutureScheduleChanged(affectedUsersForFutureAlarms)
            }

            SyncCycleResult(
                state = finalState,
                pushedCount = stats.optInt("appliedCount", 0),
                duplicateCount = stats.optInt("duplicateCount", 0),
                conflictCount = conflictCount,
                pulledProfiles = profilesArr.length(),
                pulledMedicines = medsArr.length(),
                pulledSchedules = schedulesArr.length(),
                nextCursor = nextCursor,
                shouldRefreshFutureAlarms = affectedUsersForFutureAlarms.isNotEmpty(),
                errorSummary = rejection
            )
        }
    }

    internal fun serializeProfile(user: User, consent: SyncConsentConfig): JSONObject {
        return JSONObject()
            .put("profileId", user.userId)
            .put("fullName", user.fullName)
            .put("age", user.age)
            .put("gender", user.gender.name)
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
        val gender = Gender.entries.firstOrNull { it.name == obj.optString("gender") } ?: Gender.DO_NOT_SPECIFY
        val user = existing ?: User(userId = obj.getString("profileId"), fullName = "", age = 0,
            gender = gender, contactNumber = "")
        return user.copy(fullName = obj.getString("fullName"), age = obj.getInt("age"), gender = gender)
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
