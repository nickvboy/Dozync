package com.example.dosezy.data.sync

import android.app.job.JobParameters
import android.app.job.JobService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Non-exported Android JobService triggered automatically by JobScheduler when network
 * connectivity becomes available and opt-in Dozync sync is enabled.
 */
class DozyncReconnectSyncJobService : JobService() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    @Volatile
    private var activeJob: Job? = null

    override fun onStartJob(params: JobParameters?): Boolean {
        val jobParams = params ?: return false
        if (!DozyncSyncPreferences.isEnabled(applicationContext)) {
            jobFinished(jobParams, false)
            return false
        }

        activeJob?.cancel()
        activeJob = serviceScope.launch {
            val result = runCatching {
                DozyncAutoSyncScheduler.executeBackgroundReconcile(
                    context = applicationContext,
                    reason = "job_scheduler_reconnect"
                )
            }.getOrElse {
                SyncCycleResult(state = SyncState.RETRY_SCHEDULED, errorSummary = it.javaClass.simpleName)
            }

            val pendingRemaining = runCatching {
                DozyncSyncOutboxStore.getInstance(applicationContext).pendingCount()
            }.getOrDefault(0)

            val shouldReschedule = when (result.state) {
                SyncState.RETRY_SCHEDULED, SyncState.ERROR -> true
                SyncState.SYNCED, SyncState.SYNCED_WITH_CONFLICTS -> pendingRemaining > 0
                SyncState.AUTH_REQUIRED, SyncState.OFFLINE_ONLY, SyncState.IDLE, SyncState.SYNCING -> false
            }

            jobFinished(jobParams, shouldReschedule)
        }
        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean {
        activeJob?.cancel()
        activeJob = null
        // Reschedule if opt-in sync is still enabled and work was interrupted (e.g. lost network mid-flight)
        return DozyncSyncPreferences.isEnabled(applicationContext)
    }

    override fun onDestroy() {
        super.onDestroy()
        serviceScope.cancel()
    }
}
