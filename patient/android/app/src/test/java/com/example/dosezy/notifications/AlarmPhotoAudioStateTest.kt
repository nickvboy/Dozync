package com.example.dosezy.notifications

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlarmPhotoAudioStateTest {

    @Test
    fun soundingAlarmPausesForModalAndResumesOnceOnDismiss() {
        val state = AlarmPhotoAudioState()

        assertTrue(state.onPhotoModalOpening(wasSounding = true))
        assertTrue(state.isPausedForPhotoModal())

        assertTrue(state.consumeResumeOnModalDismissed())
        assertFalse(state.isPausedForPhotoModal())
        assertFalse(state.consumeResumeOnModalDismissed())
    }

    @Test
    fun alreadySilencedAlarmStaysSilentAfterModalDismiss() {
        val state = AlarmPhotoAudioState()

        assertFalse(state.onPhotoModalOpening(wasSounding = false))
        assertFalse(state.isPausedForPhotoModal())
        assertFalse(state.consumeResumeOnModalDismissed())
    }

    @Test
    fun successfulCapturePreventsResumeAndBriefRing() {
        val state = AlarmPhotoAudioState()

        assertTrue(state.onPhotoModalOpening(wasSounding = true))
        state.onCaptureApproved()

        assertFalse(state.isPausedForPhotoModal())
        assertFalse(state.consumeResumeOnModalDismissed())
    }

    @Test
    fun manualSilencePreventsLaterResume() {
        val state = AlarmPhotoAudioState()

        assertTrue(state.onPhotoModalOpening(wasSounding = true))
        state.onManualSilence()

        assertFalse(state.isPausedForPhotoModal())
        assertFalse(state.consumeResumeOnModalDismissed())
    }

    @Test
    fun newAlarmSessionInvalidatesPriorPauseState() {
        val state = AlarmPhotoAudioState()

        assertTrue(state.onPhotoModalOpening(wasSounding = true))
        state.invalidateSession()

        assertFalse(state.isPausedForPhotoModal())
        assertFalse(state.consumeResumeOnModalDismissed())
    }
}
