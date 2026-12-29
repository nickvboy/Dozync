package com.example.dosezy.data.sync

import android.app.job.JobParameters
import android.app.job.JobService
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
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
    private val activeJobs = ConcurrentHashMap<Int, Job>()

    override fun onStartJob(params: JobParameters?): Boolean {
        val jobParams = params ?: return false
        if (!DozyncSyncPreferences.isEnabled(applicationContext)) {
            jobFinished(jobParams, false)
            return false
        }

        val job = serviceScope.launch(start = CoroutineStart.LAZY) {
            val result = runCatching {
                DozyncAutoSyncScheduler.executeBackgroundReconcile(
                    context = applicationContext,
                    reason = "job_scheduler_reconnect"
                )
            }.getOrElse {
                if (it is CancellationException) throw it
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
        activeJobs.put(jobParams.jobId, job)?.cancel()
        job.invokeOnCompletion { activeJobs.remove(jobParams.jobId, job) }
        job.start()
        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean {
        params?.let { activeJobs.remove(it.jobId)?.cancel() }
        // Reschedule if opt-in sync is still enabled and work was interrupted (e.g. lost network mid-flight)
        return DozyncSyncPreferences.isEnabled(applicationContext)
    }

    override fun onDestroy() {
        super.onDestroy()
        serviceScope.cancel()
    }
}
