package com.example.dosezy.data.sync

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.model.Gender
import com.example.dosezy.data.model.MedicationStatus
import com.example.dosezy.data.model.ScheduleEntry
import com.example.dosezy.data.model.User
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDateTime

/**
 * Manual integration test against an isolated local portal. Create the synthetic WEB account
 * and its first medicine in the portal, run firstDownload, rename that medicine in the portal,
 * then run subsequentDownload on the same emulator installation.
 */
@RunWith(AndroidJUnit4::class)
class CloudProfileImportTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val arguments = InstrumentationRegistry.getArguments()

    @Test
    fun firstDownload() = runBlocking {
        assumeTrue(arguments.getString("localCloudSyncTest") == "true")
        val database = DosezyDatabase.getInstance(context)
        assertTrue(database.userDao().getAllUsersDirect().isEmpty())
        database.userDao().insertUser(User(userId = "offline-qa", fullName = "Device-only QA",
            age = 30, gender = Gender.DO_NOT_SPECIFY, contactNumber = "", isCurrentUser = true))

        // A leftover cursor must never suppress first download when connecting.
        DozyncSyncPreferences.updateSyncOutcome(context, SyncState.SYNCED, nextCursor = 99999, markFirstSyncCompleted = true)
        DozyncSyncManager.signInAndEnable(context, "http://10.0.2.2:3317",
            "cloud-sync-qa@example.test", "CloudSyncSynthetic123!", "Cloud Sync QA").getOrThrow()
        val result = DozyncSyncManager.reconcileNow(context, database, refreshFromWeb = true)
        assertEquals(SyncState.SYNCED, result.state)
        assertEquals(0, result.pushedCount)
        assertTrue(result.nextCursor in 1..99998)
        assertTrue(context.getSharedPreferences("cloud-sync-instrumentation", 0).edit()
            .putInt("initialCursor", result.nextCursor).commit())

        val profileId = result.webProfileIds.single()
        val profiles = database.userDao().getAllUsersDirect()
        assertEquals(2, profiles.size)
        val deviceOnly = profiles.single { it.userId == "offline-qa" }
        DozyncSyncManager.enqueueProfileUpsert(context, deviceOnly)
        assertEquals(0, DozyncSyncOutboxStore.getInstance(context).pendingCount())
        assertEquals("offline-qa", profiles.single { it.isCurrentUser }.userId)
        database.userDao().setCurrentUserAtomic(profileId)
        val medicine = database.medicineDao().getMedicinesByUserDirect(profileId).single()
        assertEquals("Synthetic Web Medicine", medicine.medicationName)
        database.scheduleDao().insertScheduleEntry(ScheduleEntry(entryId = "local-dose-qa",
            userId = profileId, medicineId = medicine.medicineId, scheduledDateTime = LocalDateTime.now().minusDays(7),
            status = MedicationStatus.TAKEN_ON_TIME))
        assertNotNull(database.scheduleDao().getScheduleEntryById("local-dose-qa"))
    }

    @Test
    fun subsequentDownload() = runBlocking {
        assumeTrue(arguments.getString("localCloudSyncTest") == "true")
        val database = DosezyDatabase.getInstance(context)
        val originalCursor = context.getSharedPreferences("cloud-sync-instrumentation", 0).getInt("initialCursor", -1)
        assertTrue(originalCursor > 0)
        val profileId = database.userDao().getAllUsersDirect().single { it.isCurrentUser }.userId
        val originalId = database.medicineDao().getMedicinesByUserDirect(profileId).single().medicineId

        val result = DozyncSyncManager.reconcileNow(context, database)
        assertEquals(SyncState.SYNCED, result.state)
        assertTrue(result.nextCursor > originalCursor)
        val medicine = database.medicineDao().getMedicinesByUserDirect(profileId).single()
        assertEquals(originalId, medicine.medicineId)
        assertEquals("Synthetic Web Update", medicine.medicationName)
        assertEquals(2, database.userDao().getAllUsersDirect().size)
        assertNotNull(database.userDao().getUserByIdDirect("offline-qa"))
        assertNotNull(database.scheduleDao().getScheduleEntryById("local-dose-qa"))
    }
}
