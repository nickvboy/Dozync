package com.example.dosezy.notifications

/**
 * Tracks temporary silence of the active full-screen alarm while its photo confirmation
 * modal is open, scoped strictly to the current alarm session.
 */
internal class AlarmPhotoAudioState {
    private var sessionToken: Int = 0
    private var pausedSessionToken: Int? = null

    /**
     * Records whether the current alarm should resume audio if the photo modal closes
     * without a successful capture. Returns true if audio should be paused now.
     */
    fun onPhotoModalOpening(wasSounding: Boolean): Boolean {
        pausedSessionToken = if (wasSounding) sessionToken else null
        return wasSounding
    }

    /**
     * Consumes the pending resume for this alarm session when the photo modal closes
     * without completing capture (cancel, back, permission denial, failure, or abandonment).
     */
    fun consumeResumeOnModalDismissed(): Boolean {
        val shouldResume = pausedSessionToken == sessionToken
        pausedSessionToken = null
        return shouldResume
    }

    /** Clears pending resume once capture is approved so settling cannot briefly re-ring. */
    fun onCaptureApproved() {
        pausedSessionToken = null
    }

    /** Clears pending resume when the user manually silences the alarm. */
    fun onManualSilence() {
        pausedSessionToken = null
    }

    /** Invalidates any prior session when a new alarm arrives or the current alarm settles. */
    fun invalidateSession() {
        sessionToken += 1
        pausedSessionToken = null
    }

    fun isPausedForPhotoModal(): Boolean = pausedSessionToken == sessionToken
}
