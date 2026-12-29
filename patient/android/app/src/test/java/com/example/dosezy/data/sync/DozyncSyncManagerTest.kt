package com.example.dosezy.data.sync

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.model.DosageUnit
import com.example.dosezy.data.model.Frequency
import com.example.dosezy.data.model.FrequencyPattern
import com.example.dosezy.data.model.Gender
import com.example.dosezy.data.model.MedicationStatus
import com.example.dosezy.data.model.Medicine
import com.example.dosezy.data.model.PillShape
import com.example.dosezy.data.model.ScheduleEntry
import com.example.dosezy.data.model.User
import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.time.LocalDateTime
import java.time.LocalTime
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class DozyncSyncManagerTest {

    private lateinit var context: Context
    private lateinit var db: DosezyDatabase
    private lateinit var outboxFile: File
    private lateinit var outbox: DozyncSyncOutboxStore

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        DozyncSyncPreferences.disconnect(context)
        db = Room.inMemoryDatabaseBuilder(context, DosezyDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        outboxFile = File(context.cacheDir, "test_outbox_${UUID.randomUUID()}.db")
        outbox = DozyncSyncOutboxStore.createForTest(context, outboxFile)
    }

    @After
    fun tearDown() {
        outbox.close()
        outboxFile.delete()
        db.close()
        DozyncSyncPreferences.disconnect(context)
    }

    @Test
    fun offlineOnlyByDefault_neverEnqueuesOrCallsNetwork() = runTest {
        val user = User(
            userId = "usr_syn_offline_1",
            fullName = "Synthetic Offline User",
            age = 40,
            gender = Gender.DO_NOT_SPECIFY,
            contactNumber = "+15550199999",
            allergies = "Synthetic-Allergy",
            isCurrentUser = true
        )
        DozyncSyncManager.enqueueProfileUpsert(context, user, outbox)
        assertEquals(0, outbox.pendingCount())

        var transportCalled = false
        val result = DozyncSyncManager.reconcileNow(
            context = context,
            database = db,
            outbox = outbox,
            transport = object : SyncTransport {
                override fun postJson(url: String, bearerToken: String?, bodyJson: String): SyncTransportResponse {
                    transportCalled = true
                    return SyncTransportResponse(200, "{}")
                }
            }
        )
        assertFalse(transportCalled)
        assertEquals(SyncState.OFFLINE_ONLY, result.state)
    }

    @Test
    fun privacyByDefault_stripsSensitiveProfileFieldsAndVerificationBadges() {
        val user = User(
            userId = "usr_syn_privacy_1",
            fullName = "Synthetic Privacy User",
            age = 45,
            gender = Gender.FEMALE,
            contactNumber = "+15550101234",
            allergies = "Synthetic-Allergy-Secret",
            medicalConditions = "Synthetic-Condition-Secret",
            isCurrentUser = true
        )
        val defaultConsent = SyncConsentConfig()
        val serialized = DozyncSyncManager.serializeProfile(user, defaultConsent)
        assertTrue(serialized.isNull("contactNumber"))
        assertTrue(serialized.isNull("allergies"))
        assertTrue(serialized.isNull("medicalConditions"))

        // Verify schedule entry defaults to LOCAL_DEVICE_UNVERIFIED when verification badge consent is false
        DozyncSyncPreferences.configureAccount(context, "http://127.0.0.1:3000", "tok_test_1234567890123456")
        val entry = ScheduleEntry(
            entryId = "med_1_2026_12_29_08_00",
            userId = user.userId,
            medicineId = "med_1",
            scheduledDateTime = LocalDateTime.of(2026, 12, 29, 8, 0),
            status = MedicationStatus.TAKEN_ON_TIME,
            takenAt = LocalDateTime.of(2026, 12, 29, 8, 5)
        )
        DozyncSyncManager.enqueueScheduleEntryUpsert(
            context = context,
            entry = entry,
            verificationSource = SyncVerificationSource.LOCAL_PHOTO_AND_LOCATION,
            outbox = outbox
        )
        val queued = outbox.getDueItems().single()
        val payload = JSONObject(queued.payloadJson!!)
        assertEquals("LOCAL_DEVICE_UNVERIFIED", payload.getString("verificationSource"))
        assertFalse(payload.has("photoBase64"))
        assertFalse(payload.has("latitude"))
        assertFalse(payload.has("longitude"))
    }

    @Test
    fun offlineEdit_reconnectPushAndWebPull_neverReplaysPastAlarms() = runTest {
        DozyncSyncPreferences.configureAccount(context, "http://127.0.0.1:3000", "tok_test_1234567890123456")
        val user = User(
            userId = "usr_syn_sync_1",
            fullName = "Synthetic Sync User",
            age = 38,
            gender = Gender.DO_NOT_SPECIFY,
            contactNumber = "+15550109999",
            isCurrentUser = true
        )
        val med = Medicine(
            medicineId = "med_syn_1",
            userId = user.userId,
            medicationName = "Syntholox",
            dosage = 500.0,
            dosageUnit = DosageUnit.MG,
            timesPerDay = 1,
            frequency = Frequency(pattern = FrequencyPattern.DAILY),
            scheduledTimes = listOf(LocalTime.of(8, 0)),
            currentStock = 20.0,
            refillThreshold = 5.0,
            pillShape = PillShape.ROUND,
            pillColor = "#6339B5"
        )
        db.userDao().insertUser(user)
        db.medicineDao().insertMedicine(med)

        // Simulate offline edits enqueued while disconnected
        DozyncSyncManager.enqueueSafeFirstSync(context, db, outbox)
        assertEquals(2, outbox.pendingCount())

        // Attempt 1: Offline network failure -> retains outbox & schedules retry backoff
        val failedResult = DozyncSyncManager.reconcileNow(
            context = context,
            database = db,
            outbox = outbox,
            nowMs = 1_000L,
            transport = object : SyncTransport {
                override fun postJson(url: String, bearerToken: String?, bodyJson: String): SyncTransportResponse {
                    throw java.io.IOException("Offline")
                }
            }
        )
        assertEquals(SyncState.RETRY_SCHEDULED, failedResult.state)
        assertEquals(2, outbox.pendingCount())

        // Attempt 2: Reconnect after backoff -> pushes outbox, pulls a past web-logged dose (must NOT trigger alarm reschedule!)
        var alarmRefreshCount = 0
        val pastTime = LocalDateTime.now().minusDays(2).withSecond(0).withNano(0)
        val pastStr = String.format(
            java.util.Locale.US,
            "%04d-%02d-%02dT%02d:%02d",
            pastTime.year, pastTime.monthValue, pastTime.dayOfMonth, pastTime.hour, pastTime.minute
        )

        val successResult = DozyncSyncManager.reconcileNow(
            context = context,
            database = db,
            outbox = outbox,
            nowMs = 60_000L,
            transport = object : SyncTransport {
                override fun postJson(url: String, bearerToken: String?, bodyJson: String): SyncTransportResponse {
                    val req = JSONObject(bodyJson)
                    val mutations = req.getJSONArray("mutations")
                    val acks = JSONArray()
                    for (i in 0 until mutations.length()) {
                        val m = mutations.getJSONObject(i)
                        acks.put(
                            JSONObject()
                                .put("idempotencyKey", m.getString("idempotencyKey"))
                                .put("entityType", m.getString("entityType"))
                                .put("entityId", m.getString("entityId"))
                                .put("status", "APPLIED")
                                .put("serverRevision", i + 1)
                        )
                    }
                    val pulledSchedule = JSONObject()
                        .put("entryId", "med_syn_1_past_web_entry")
                        .put("profileId", user.userId)
                        .put("medicineId", med.medicineId)
                        .put("scheduledLocalDateTime", pastStr)
                        .put("status", "TAKEN_ON_TIME")
                        .put("takenAtLocal", pastStr)
                        .put("dosage", 500.0)
                        .put("doseNotes", "Logged on web portal (synthetic)")
                        .put("deletedAt", JSONObject.NULL)

                    val resp = JSONObject()
                        .put("protocolVersion", 1)
                        .put("serverTimestamp", "2026-12-29T16:00:00Z")
                        .put("nextCursor", 5)
                        .put("stats", JSONObject().put("appliedCount", 2).put("duplicateCount", 0).put("conflictCount", 0))
                        .put("acknowledgements", acks)
                        .put(
                            "deltas",
                            JSONObject()
                                .put("profiles", JSONArray())
                                .put("medicines", JSONArray())
                                .put("scheduleEntries", JSONArray().put(pulledSchedule))
                        )
                    return SyncTransportResponse(200, resp.toString())
                }
            },
            onFutureScheduleChanged = { alarmRefreshCount++ }
        )

        assertEquals(SyncState.SYNCED, successResult.state)
        assertEquals(0, outbox.pendingCount())
        assertEquals(5, DozyncSyncPreferences.getLastCursor(context))
        assertEquals(0, alarmRefreshCount) // Historical synced entry must NOT trigger alarm replay!

        // Verify pulled web entry is now persisted in local Android Room DB
        val pulled = db.scheduleDao().getScheduleEntryById("med_syn_1_past_web_entry")
        assertNotNull(pulled)
        assertEquals(MedicationStatus.TAKEN_ON_TIME, pulled!!.status)
        assertEquals("Logged on web portal (synthetic)", pulled.doseNotes)
    }
}
