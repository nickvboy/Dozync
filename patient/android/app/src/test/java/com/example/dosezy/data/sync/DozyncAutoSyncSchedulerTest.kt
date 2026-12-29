package com.example.dosezy.data.sync

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.model.DosageUnit
import com.example.dosezy.data.model.Frequency
import com.example.dosezy.data.model.FrequencyPattern
import com.example.dosezy.data.model.Gender
import com.example.dosezy.data.model.Medicine
import com.example.dosezy.data.model.PillShape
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
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.charset.StandardCharsets
import java.time.LocalTime
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class DozyncAutoSyncSchedulerTest {

    private lateinit var context: Context
    private lateinit var db: DosezyDatabase
    private lateinit var outbox: DozyncSyncOutboxStore

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        DozyncSyncOutboxStore.resetInstanceForTest()
        DozyncAutoSyncScheduler.resetForTest(context)
        DozyncSyncPreferences.disconnect(context)
        outbox = DozyncSyncOutboxStore.getInstance(context)
        outbox.clearAll()
        db = Room.inMemoryDatabaseBuilder(context, DosezyDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        DosezyDatabase.setInstance(db)
    }

    @After
    fun tearDown() {
        DozyncAutoSyncScheduler.resetForTest(context)
        DozyncSyncPreferences.disconnect(context)
        runCatching { outbox.clearAll() }
        DozyncSyncOutboxStore.resetInstanceForTest()
        DosezyDatabase.setInstance(null)
        db.close()
    }

    @Test
    fun offlineOnlyByDefault_schedulesNoJobAndIgnoresReconnect() {
        var autoSyncCalls = 0
        DozyncAutoSyncScheduler.bypassRealReconcileForTest = { _, _ -> autoSyncCalls++ }

        DozyncAutoSyncScheduler.initializeIfOptedIn(context)
        assertFalse(DozyncAutoSyncScheduler.scheduleSyncOnReconnect(context))

        val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
        assertNull(scheduler.getPendingJob(DozyncAutoSyncScheduler.JOB_ID_RECONNECT_SYNC))

        DozyncAutoSyncScheduler.lastObservedOnline = false
        DozyncAutoSyncScheduler.handleNetworkAvailabilityChange(context, isOnline = true, reason = "network_available")
        assertEquals(0, autoSyncCalls)
    }

    @Test
    fun offlineMutation_schedulesNetworkJob_andReconnectReconcilesOverHttpAutomatically() {
        val receivedAuthHeaders = CopyOnWriteArrayList<String?>()
        val receivedProtocolHeaders = CopyOnWriteArrayList<String?>()
        val requestCount = AtomicInteger(0)

        // Real loopback-only TCP HTTP server using standard java.net.ServerSocket
        val serverSocket = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
        val serverThread = Thread {
            while (!serverSocket.isClosed) {
                val client = try {
                    serverSocket.accept()
                } catch (_: Exception) {
                    break
                }
                client.use { sock ->
                    val input = BufferedInputStream(sock.getInputStream())
                    val headerLines = mutableListOf<String>()
                    val lineBuf = ByteArrayOutputStream()
                    while (true) {
                        val b = input.read()
                        if (b == -1) break
                        if (b == '\n'.code) {
                            val line = lineBuf.toString(StandardCharsets.UTF_8.name()).trimEnd('\r')
                            lineBuf.reset()
                            if (line.isEmpty()) break
                            headerLines.add(line)
                        } else {
                            lineBuf.write(b)
                        }
                    }

                    val headers = mutableMapOf<String, String>()
                    for (line in headerLines.drop(1)) {
                        val sep = line.indexOf(':')
                        if (sep > 0) {
                            headers[line.substring(0, sep).trim().lowercase()] = line.substring(sep + 1).trim()
                        }
                    }
                    val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
                    val bodyBytes = ByteArray(contentLength)
                    var readTotal = 0
                    while (readTotal < contentLength) {
                        val n = input.read(bodyBytes, readTotal, contentLength - readTotal)
                        if (n <= 0) break
                        readTotal += n
                    }

                    requestCount.incrementAndGet()
                    receivedAuthHeaders.add(headers["authorization"])
                    receivedProtocolHeaders.add(headers["x-dozync-sync-protocol"])

                    val reqJson = JSONObject(String(bodyBytes, StandardCharsets.UTF_8))
                    val mutations = reqJson.getJSONArray("mutations")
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

                    val webMed = JSONObject()
                        .put("medicineId", "med_web_pulled_01")
                        .put("profileId", "usr_syn_reconnect_1")
                        .put("medicationName", "Placebinol WebAutoPull")
                        .put("dosage", 1.0)
                        .put("dosageUnit", "TABLET")
                        .put("timesPerDay", 1)
                        .put(
                            "frequency",
                            JSONObject()
                                .put("pattern", "DAILY")
                                .put("isRollingInterval", false)
                                .put("asNeededNotifyEligible", true)
                        )
                        .put("scheduledTimes", JSONArray().put("20:00"))
                        .put("currentStock", 30.0)
                        .put("refillThreshold", 5.0)
                        .put("autoDeductOnTake", true)
                        .put("pillShape", "CAPSULE")
                        .put("pillColor", "#10B981")
                        .put("isArchived", false)
                        .put("deletedAt", JSONObject.NULL)

                    val respJson = JSONObject()
                        .put("protocolVersion", 1)
                        .put("serverTimestamp", "2026-12-29T16:30:00Z")
                        .put("nextCursor", 9)
                        .put(
                            "stats",
                            JSONObject()
                                .put("appliedCount", mutations.length())
                                .put("duplicateCount", 0)
                                .put("conflictCount", 0)
                        )
                        .put("acknowledgements", acks)
                        .put(
                            "deltas",
                            JSONObject()
                                .put("profiles", JSONArray())
                                .put("medicines", JSONArray().put(webMed))
                                .put("scheduleEntries", JSONArray())
                        )

                    val respBytes = respJson.toString().toByteArray(StandardCharsets.UTF_8)
                    val httpResp = "HTTP/1.1 200 OK\r\n" +
                        "Content-Type: application/json\r\n" +
                        "Content-Length: ${respBytes.size}\r\n" +
                        "Connection: close\r\n\r\n"
                    val out = sock.getOutputStream()
                    out.write(httpResp.toByteArray(StandardCharsets.UTF_8))
                    out.write(respBytes)
                    out.flush()
                }
            }
        }
        serverThread.isDaemon = true
        serverThread.start()

        try {
            val port = serverSocket.localPort
            DozyncSyncPreferences.configureAccount(
                context = context,
                serverBaseUrl = "http://127.0.0.1:$port",
                deviceToken = "dzc_v1_synthetic_reconnect_token_123456"
            )

            val user = User(
                userId = "usr_syn_reconnect_1",
                fullName = "Synthetic Reconnect User",
                age = 36,
                gender = Gender.DO_NOT_SPECIFY,
                contactNumber = "+15550108888",
                isCurrentUser = true
            )
            val med = Medicine(
                medicineId = "med_syn_offline_01",
                userId = user.userId,
                medicationName = "Syntholox OfflineEdit",
                dosage = 250.0,
                dosageUnit = DosageUnit.MG,
                timesPerDay = 1,
                frequency = Frequency(pattern = FrequencyPattern.DAILY),
                scheduledTimes = listOf(LocalTime.of(8, 0)),
                currentStock = 15.0,
                refillThreshold = 5.0,
                pillShape = PillShape.ROUND,
                pillColor = "#6339B5"
            )

            runTest {
                db.userDao().insertUser(user)
                db.medicineDao().insertMedicine(med)
            }

            // Device is offline when mutation is enqueued
            DozyncAutoSyncScheduler.lastObservedOnline = false
            DozyncSyncManager.enqueueMedicineUpsert(context, med, outbox)
            assertEquals(1, outbox.pendingCount())

            // Verify durable OS JobScheduler reconnect job was scheduled with NETWORK_TYPE_ANY
            val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
            val pendingJob = scheduler.getPendingJob(DozyncAutoSyncScheduler.JOB_ID_RECONNECT_SYNC)
            assertNotNull(pendingJob)
            assertEquals(JobInfo.NETWORK_TYPE_ANY, pendingJob!!.networkType)

            // Wait for automatic reconciliation triggered by offline -> online reconnect transition
            val latch = CountDownLatch(1)
            var capturedReason: String? = null
            var capturedState: SyncState? = null
            DozyncAutoSyncScheduler.onAutoSyncAttemptedForTest = { reason, result ->
                capturedReason = reason
                capturedState = result.state
                latch.countDown()
            }

            DozyncAutoSyncScheduler.handleNetworkAvailabilityChange(
                context = context,
                isOnline = true,
                reason = "network_available"
            )

            assertTrue("Expected automatic reconnect sync to complete", latch.await(10, TimeUnit.SECONDS))
            assertEquals("network_available", capturedReason)
            assertEquals(SyncState.SYNCED, capturedState)
            assertEquals(0, outbox.pendingCount())
            assertEquals(9, DozyncSyncPreferences.getLastCursor(context))
            assertEquals(1, requestCount.get())
            assertEquals("Bearer dzc_v1_synthetic_reconnect_token_123456", receivedAuthHeaders.single())
            assertEquals("1", receivedProtocolHeaders.single())

            // Duplicate online notification while already online does not flood server
            DozyncAutoSyncScheduler.handleNetworkAvailabilityChange(
                context = context,
                isOnline = true,
                reason = "capabilities_online"
            )
            assertEquals(1, requestCount.get())

            // Verify web-added medication was automatically pulled into local Android Room DB
            runTest {
                val pulled = db.medicineDao().getMedicineByIdDirect("med_web_pulled_01")
                assertNotNull(pulled)
                assertEquals("Placebinol WebAutoPull", pulled!!.medicationName)
            }
        } finally {
            serverSocket.close()
        }
    }

    @Test
    fun disconnect_cancelsScheduledJobAndPreservesLocalRoomData() = runTest {
        DozyncSyncPreferences.configureAccount(
            context = context,
            serverBaseUrl = "http://127.0.0.1:3040",
            deviceToken = "dzc_v1_synthetic_disconnect_token_123"
        )
        val user = User(
            userId = "usr_syn_keep_local",
            fullName = "Synthetic Local Survivor",
            age = 50,
            gender = Gender.DO_NOT_SPECIFY,
            contactNumber = "",
            isCurrentUser = true
        )
        db.userDao().insertUser(user)

        assertTrue(DozyncAutoSyncScheduler.scheduleSyncOnReconnect(context))
        val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
        assertNotNull(scheduler.getPendingJob(DozyncAutoSyncScheduler.JOB_ID_RECONNECT_SYNC))

        DozyncAutoSyncScheduler.stopMonitoring(context)
        DozyncSyncPreferences.disconnect(context)

        assertNull(scheduler.getPendingJob(DozyncAutoSyncScheduler.JOB_ID_RECONNECT_SYNC))
        assertEquals(SyncState.OFFLINE_ONLY, DozyncSyncPreferences.getSyncState(context))
        assertNotNull(db.userDao().getUserByIdDirect("usr_syn_keep_local"))
    }
}
