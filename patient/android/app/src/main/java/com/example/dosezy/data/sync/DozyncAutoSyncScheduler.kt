package com.example.dosezy.data.sync

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import androidx.annotation.VisibleForTesting
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.repository.ScheduleRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Coordinates automatic opt-in synchronization on connectivity restoration and local mutations.
 *
 * Guarantees:
 * - Strictly opt-in: does nothing, registers no network callbacks, and schedules zero jobs when
 *   DozyncSyncPreferences.isEnabled(context) is false (OFFLINE_ONLY).
 * - Never blocks local Room writes, alarms, snoozes, photo/location gates, or carrier SMS.
 * - Uses native Android JobScheduler (NETWORK_TYPE_ANY + exponential backoff) for durable
 *   process-death-safe reconnect sync, paired with ConnectivityManager.NetworkCallback for
 *   immediate foreground reconciliation when the device regains connectivity.
 */
object DozyncAutoSyncScheduler {
    const val JOB_ID_RECONNECT_SYNC = 48201
    private const val INITIAL_BACKOFF_MS = 15_000L
    private const val MUTATION_DEBOUNCE_MS = 1_500L

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val callbackRegistered = AtomicBoolean(false)
    @Volatile
    private var activeCallback: ConnectivityManager.NetworkCallback? = null
    @Volatile
    private var pendingDebounceJob: Job? = null
    @Volatile
    internal var lastObservedOnline: Boolean = false

    @VisibleForTesting
    internal var transportOverride: SyncTransport? = null

    @VisibleForTesting
    internal var onAutoSyncAttemptedForTest: ((String, SyncCycleResult) -> Unit)? = null

    @VisibleForTesting
    internal var bypassRealReconcileForTest: ((Context, String) -> Unit)? = null

    private const val RECOVERY_JOB_ID = 0x445A53

    fun scheduleJournalRecovery(context: Context) {
        val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
        if (scheduler.getPendingJob(RECOVERY_JOB_ID) != null) return
        val service = ComponentName(context, DozyncReconnectSyncJobService::class.java)
        val recovery = JobInfo.Builder(RECOVERY_JOB_ID, service)
            .setPersisted(true)
            .setPeriodic(15 * 60 * 1000L)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .build()
        scheduler.schedule(recovery)
    }

    fun initializeIfOptedIn(context: Context) {
        val appContext = context.applicationContext
        if (!DozyncSyncPreferences.isEnabled(appContext)) {
            stopMonitoring(appContext)
            return
        }
        startMonitoring(appContext)
        scheduleJournalRecovery(appContext)
        val outboxCount = runCatching { DozyncSyncOutboxStore.getInstance(appContext).pendingCount() }.getOrDefault(0)
        if (outboxCount > 0 || DozyncSyncPreferences.testToken == null || !DozyncSyncPreferences.isFirstSyncCompleted(appContext)) {
            scheduleSyncOnReconnect(appContext)
        }
    }

    fun isNetworkConnected(context: Context): Boolean {
        return runCatching {
            val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return false
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }.getOrDefault(false)
    }

    /**
     * Schedules an OS-managed JobScheduler job requiring network connectivity so offline edits
     * or failed sync cycles reconcile automatically when connectivity returns (even after process death).
     */
    fun scheduleSyncOnReconnect(context: Context, minimumLatencyMs: Long = 0L): Boolean {
        val appContext = context.applicationContext
        if (!DozyncSyncPreferences.isEnabled(appContext)) {
            cancelScheduledSync(appContext)
            return false
        }
        val scheduler = appContext.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler
            ?: return false

        val component = ComponentName(appContext, DozyncReconnectSyncJobService::class.java)
        val builder = JobInfo.Builder(JOB_ID_RECONNECT_SYNC, component)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setBackoffCriteria(INITIAL_BACKOFF_MS, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
            .setPersisted(true)
        if (minimumLatencyMs > 0L) {
            builder.setMinimumLatency(minimumLatencyMs)
        }

        return runCatching {
            scheduler.schedule(builder.build()) == JobScheduler.RESULT_SUCCESS
        }.getOrDefault(false)
    }

    fun cancelScheduledSync(context: Context) {
        runCatching {
            val scheduler = context.applicationContext.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler
            scheduler?.cancel(JOB_ID_RECONNECT_SYNC)
        }
    }

    /**
     * Registers a lightweight default network callback while opt-in sync is active.
     * Fires immediate background reconciliation when transitioning from offline -> online.
     */
    fun startMonitoring(context: Context) {
        val appContext = context.applicationContext
        if (!DozyncSyncPreferences.isEnabled(appContext)) return
        if (!callbackRegistered.compareAndSet(false, true)) return

        lastObservedOnline = isNetworkConnected(appContext)
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        if (cm == null) {
            callbackRegistered.set(false)
            return
        }

        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                handleNetworkAvailabilityChange(appContext, isOnline = true, reason = "network_available")
            }

            override fun onLost(network: Network) {
                handleNetworkAvailabilityChange(appContext, isOnline = isNetworkConnected(appContext), reason = "network_lost")
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                val hasInternet = networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                if (hasInternet) {
                    handleNetworkAvailabilityChange(appContext, isOnline = true, reason = "capabilities_online")
                }
            }
        }

        val registered = runCatching {
            cm.registerDefaultNetworkCallback(callback)
            activeCallback = callback
            true
        }.getOrDefault(false)

        if (!registered) {
            callbackRegistered.set(false)
        }
    }

    fun stopMonitoring(context: Context) {
        val appContext = context.applicationContext
        pendingDebounceJob?.cancel()
        pendingDebounceJob = null
        cancelScheduledSync(appContext)
        (appContext.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler)?.cancel(RECOVERY_JOB_ID)

        val cb = activeCallback
        activeCallback = null
        callbackRegistered.set(false)
        lastObservedOnline = false

        if (cb != null) {
            runCatching {
                val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                cm?.unregisterNetworkCallback(cb)
            }
        }
    }

    /**
     * Called non-blockingly after a local Room mutation is persisted to the durable outbox.
     * Guarantees durable JobScheduler scheduling for offline resilience, and triggers a debounced
     * live reconciliation when online.
     */
    fun notifyLocalMutationEnqueued(context: Context) {
        val appContext = context.applicationContext
        if (!DozyncSyncPreferences.isEnabled(appContext)) return

        scheduleSyncOnReconnect(appContext)

        if (isNetworkConnected(appContext)) {
            triggerDebouncedReconcile(appContext, reason = "local_mutation_online")
        }
    }

    internal fun handleNetworkAvailabilityChange(context: Context, isOnline: Boolean, reason: String) {
        val appContext = context.applicationContext
        val wasOnline = lastObservedOnline
        lastObservedOnline = isOnline

        if (!DozyncSyncPreferences.isEnabled(appContext)) return

        if (isOnline && !wasOnline) {
            // Device transitioned from offline -> online: immediately flush durable outbox & pull remote web edits
            triggerImmediateReconcile(appContext, reason)
        }
    }

    private fun triggerDebouncedReconcile(context: Context, reason: String) {
        pendingDebounceJob?.cancel()
        pendingDebounceJob = scope.launch {
            delay(MUTATION_DEBOUNCE_MS)
            executeBackgroundReconcile(context, reason)
        }
    }

    internal fun triggerImmediateReconcile(context: Context, reason: String) {
        pendingDebounceJob?.cancel()
        scope.launch {
            executeBackgroundReconcile(context, reason)
        }
    }

    internal suspend fun executeBackgroundReconcile(context: Context, reason: String): SyncCycleResult {
        val appContext = context.applicationContext
        if (!DozyncSyncPreferences.isEnabled(appContext)) {
            return SyncCycleResult(state = SyncState.OFFLINE_ONLY)
        }

        val testBypass = bypassRealReconcileForTest
        if (testBypass != null) {
            testBypass.invoke(appContext, reason)
            return SyncCycleResult(state = SyncState.SYNCED)
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return SyncCycleResult(state = SyncState.IDLE)
        }

        val db = DosezyDatabase.getInstance(appContext)
        val transport = transportOverride ?: HttpSyncTransport()
        val result = DozyncSyncManager.reconcileNow(
            context = appContext,
            database = db,
            transport = transport
        ) { affectedUsers ->
            // Only refreshes future PENDING alarms; never replays historical notifications or SMS
            val repo = ScheduleRepository(db)
            affectedUsers.forEach { uid ->
                runCatching { repo.rescheduleAllAlarms(uid, appContext) }
            }
        }

        if (reason != "job_scheduler_reconnect" && (result.state == SyncState.RETRY_SCHEDULED || result.state == SyncState.ERROR)) {
            scheduleSyncOnReconnect(appContext, minimumLatencyMs = INITIAL_BACKOFF_MS)
        } else if (result.state == SyncState.AUTH_REQUIRED) {
            cancelScheduledSync(appContext)
        }

        onAutoSyncAttemptedForTest?.invoke(reason, result)
        return result
    }

    @VisibleForTesting
    internal fun resetForTest(context: Context) {
        stopMonitoring(context)
        transportOverride = null
        onAutoSyncAttemptedForTest = null
        bypassRealReconcileForTest = null
    }
}
