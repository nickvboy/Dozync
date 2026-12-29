package com.example.dosezy.data.sync

import androidx.room.withTransaction
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.model.DosageUnit
import com.example.dosezy.data.model.Frequency
import com.example.dosezy.data.model.FrequencyPattern
import com.example.dosezy.data.model.Gender
import com.example.dosezy.data.model.Medicine
import com.example.dosezy.data.model.MedicationStatus
import com.example.dosezy.data.model.User
import com.example.dosezy.data.repository.MedicineRepository
import com.example.dosezy.data.repository.ScheduleRepository
import com.example.dosezy.data.repository.UserRepository
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException
import java.time.Instant
import java.time.LocalTime
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class PortalIntegrationTest {
    @Test
    fun createsAnAccountThenAProfileAndRecoversDirectDatabaseEdits() = runBlocking {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("localPortalTest") == "true")
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val database = DosezyDatabase.getInstance(context)
        assertNull("Use a fresh emulator installation", DozyncSyncPreferences.accountId(context))
        val origin = "http://10.0.2.2:3317"
        val email = "fresh-${UUID.randomUUID()}@example.test"
        val password = "SyntheticPass123!"
        val session = DozyncSyncManager.createAccount(context, origin, "Synthetic account", email, password)
        assertEquals(DozyncSyncPreferences.getOrCreateDeviceId(context), session.deviceId)
        assertFalse(DozyncSyncPreferences.isEnabled(context))
        assertTrue(database.userDao().getAllUsersDirect().isEmpty())
        val patient = User(fullName = "Synthetic patient", age = 46,
            gender = Gender.DO_NOT_SPECIFY, contactNumber = "")
        DozyncAutoSyncScheduler.bypassRealReconcileForTest = { _, _ -> }
        try {
            DozyncSyncManager.enableSync(context, database, session, localId = null, remoteId = null, newProfile = patient)
            assertEquals(SyncState.SYNCED, DozyncSyncManager.reconcileNow(context, database).state)

            val rollback = runCatching {
                database.withTransaction {
                    database.userDao().updateUser(patient.copy(fullName = "Rolled back"))
                    error("Cancel the local transaction")
                }
            }
            assertTrue(rollback.isFailure)
            val links = DozyncSyncPreferences.links(context)
            assertTrue(DozyncMutationJournal.pending(database.openHelper.writableDatabase, links).isEmpty())

            // Direct DAO writes exercise the commit-to-journal path without any repository enqueue hook.
            val edited = database.userDao().getUserByIdDirect(patient.userId)!!.copy(fullName = "Synthetic recovered change")
            database.userDao().updateUser(edited)
            assertEquals(0, DozyncSyncOutboxStore.getInstance(context).pendingCount())
            assertEquals(1, DozyncMutationJournal.pending(database.openHelper.writableDatabase, links).size)
            database.close()
            DosezyDatabase.setInstance(null)
            val reopened = DosezyDatabase.getInstance(context)
            assertEquals(SyncState.SYNCED, DozyncSyncManager.reconcileNow(context, reopened).state)
            assertTrue(DozyncMutationJournal.pending(reopened.openHelper.writableDatabase, links).isEmpty())

            val response = HttpSyncTransport().postJson("$origin/api/v1/sync", session.token,
                JSONObject().put("deviceId", session.deviceId).put("sinceCursor", 0).toString())
            assertEquals(200, response.statusCode)
            val profiles = JSONObject(response.body).getJSONObject("deltas").getJSONArray("profiles")
            assertEquals(1, profiles.length())
            assertEquals(edited.fullName, profiles.getJSONObject(0).getString("fullName"))
            assertTrue(DozyncSyncManager.signOut(context))
            val signedInAgain = DozyncSyncManager.signIn(context, origin, email, password)
            assertEquals(edited.fullName, signedInAgain.profiles.single().name)
            assertTrue(DozyncSyncManager.cancelSignIn(signedInAgain))
        } finally {
            DozyncAutoSyncScheduler.bypassRealReconcileForTest = null
        }
    }

    @Test
    fun linkedProfileKeepsOfflineChangesAndRejectsAccountSwitch() = runBlocking {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue("Requires a disposable emulator and local portal", args.getString("localPortalTest") == "true")
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val database = DosezyDatabase.getInstance(context)
        assertNull("Use a fresh emulator installation", DozyncSyncPreferences.accountId(context))
        val baseUrl = "http://10.0.2.2:3317"
        val transport = HttpSyncTransport()
        val password = "SyntheticPass123!"
        val stamp = UUID.randomUUID().toString()
        val email = "android-$stamp@example.test"
        val otherEmail = "other-$stamp@example.test"
        for (address in listOf(email, otherEmail)) {
            val registered = transport.postJson("$baseUrl/api/v1/auth/register", null,
                JSONObject().put("email", address).put("password", password)
                    .put("displayName", "Synthetic portal patient").toString())
            assertEquals(201, registered.statusCode)
        }
        val local = User(fullName = "Synthetic device patient", age = 44,
            gender = Gender.DO_NOT_SPECIFY, contactNumber = "555-0100", isCurrentUser = true)
        val privateUser = local.copy(userId = UUID.randomUUID().toString(), fullName = "Synthetic unlinked patient", isCurrentUser = false)
        val users = UserRepository(database, context)
        users.insertUser(local)
        users.insertUser(privateUser)
        val session = DozyncSyncManager.signIn(context, baseUrl, email, password)
        val portalProfile = session.profiles.single()
        assertFalse(DozyncSyncPreferences.isEnabled(context))
        assertEquals("Synthetic device patient", database.userDao().getUserByIdDirect(local.userId)?.fullName)
        DozyncSyncManager.enableSync(context, database, session, local.userId, portalProfile.id)
        assertNull(DozyncSyncManager.reconcileNow(context, database).errorSummary)
        assertEquals(portalProfile.name, database.userDao().getUserByIdDirect(local.userId)?.fullName)
        assertEquals("555-0100", database.userDao().getUserByIdDirect(local.userId)?.contactNumber)
        assertEquals(session.token, DozyncSyncPreferences.getDeviceToken(context))
        val storedPrefs = context.getSharedPreferences(DozyncSyncPreferences.PREFS_NAME, 0)
        assertFalse(storedPrefs.all.values.contains(session.token))

        val failing = object : SyncTransport {
            override fun postJson(url: String, bearerToken: String?, bodyJson: String): SyncTransportResponse {
                throw IOException("Synthetic outage")
            }
        }
        DozyncAutoSyncScheduler.stopMonitoring(context)
        DozyncAutoSyncScheduler.bypassRealReconcileForTest = { _, _ -> }
        val schedules = ScheduleRepository(database)
        val medicines = MedicineRepository(database, schedules, context)
        val medicine = Medicine(
            medicineId = UUID.randomUUID().toString(), userId = local.userId, medicationName = "Synthetic Android medicine",
            dosage = 1.0, dosageUnit = DosageUnit.TABLET, timesPerDay = 1,
            frequency = Frequency(FrequencyPattern.DAILY), scheduledTimes = listOf(LocalTime.of(21, 30)))
        medicines.insertMedicine(medicine)
        val failureTime = System.currentTimeMillis()
        assertEquals(SyncState.RETRY_SCHEDULED,
            DozyncSyncManager.reconcileNow(context, database, transport = failing, nowMs = failureTime).state)
        assertNotNull(database.medicineDao().getMedicineByIdDirect(medicine.medicineId))
        assertNull(DozyncSyncManager.reconcileNow(context, database, nowMs = failureTime + 600_000).errorSummary)

        fun remoteSync(peer: PortalSession, mutations: JSONArray = JSONArray()): JSONObject {
            val result = transport.postJson("$baseUrl/api/v1/sync", peer.token,
                JSONObject().put("deviceId", peer.deviceId).put("sinceCursor", 0).put("mutations", mutations).toString())
            assertEquals(200, result.statusCode)
            return JSONObject(result.body).getJSONObject("deltas")
        }

        val deltas = remoteSync(session)
        assertEquals(1, deltas.getJSONArray("profiles").length())
        assertTrue(deltas.getJSONArray("profiles").getJSONObject(0).isNull("contactNumber"))
        assertEquals(medicine.medicineId, deltas.getJSONArray("medicines").getJSONObject(0).getString("medicineId"))
        val slots = deltas.getJSONArray("scheduleEntries")
        assertTrue(slots.length() > 0)
        val slot = slots.getJSONObject(0)
        val entry = slot.getString("entryId")
        val remoteDose = JSONObject().put("entryId", entry).put("profileId", portalProfile.id)
            .put("medicineId", medicine.medicineId).put("scheduledLocalDateTime", slot.getString("scheduledLocalDateTime"))
            .put("status", "TAKEN_ON_TIME").put("doseNotes", "Synthetic remote dose")
        remoteSync(session, JSONArray().put(JSONObject().put("idempotencyKey", UUID.randomUUID().toString())
            .put("entityType", "SCHEDULE_ENTRY").put("entityId", entry).put("operation", "UPSERT")
            .put("clientUpdatedAt", Instant.now().plusSeconds(2).toString()).put("payload", remoteDose)))
        assertNull(DozyncSyncManager.reconcileNow(context, database).errorSummary)
        assertEquals(MedicationStatus.TAKEN_ON_TIME, database.scheduleDao().getScheduleEntryById(entry)?.status)

        assertTrue(DozyncSyncManager.signOut(context))
        val revoked = transport.postJson("$baseUrl/api/v1/sync", session.token, "{}")
        assertEquals(401, revoked.statusCode)
        assertTrue(runCatching { DozyncSyncManager.signIn(context, baseUrl, otherEmail, password) }.isFailure)
        assertNotNull(database.medicineDao().getMedicineByIdDirect(medicine.medicineId))
        assertFalse(DozyncSyncPreferences.isEnabled(context))
        DozyncAutoSyncScheduler.bypassRealReconcileForTest = null
    }
}
