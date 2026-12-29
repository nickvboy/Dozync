package com.example.dosezy.notifications.location

import android.Manifest
import android.app.AlarmManager
import android.app.Application
import android.content.Intent
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class LocationSnoozesTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()
    private val manager = context.getSystemService(AlarmManager::class.java)
    private val homePlace = SavedPlace("place-1", "Home", 51.5000, -0.1200, 150, "rev-1")

    @Before
    fun resetState() {
        LocationSnoozes.setEnabled(context, false)
        LocationSnoozes.removeConfiguredPlace(context)
    }

    @Test
    fun disabledByDefaultAndOrdinarySnoozeRestored() {
        assertFalse(LocationSnoozes.enabled(context))
        assertNull(LocationSnoozes.configuredPlace(context))
        assertFalse(LocationSnoozes.isTakeVerificationRequired(context))
        assertFalse(LocationSnoozes.canMonitorArrival(context))
    }

    @Test
    fun singleConfiguredPlaceReplacesAndRemovesCleanly() {
        LocationSnoozes.setEnabled(context, true)
        assertFalse(LocationSnoozes.isTakeVerificationRequired(context))

        LocationSnoozes.saveConfiguredPlace(context, homePlace)
        assertTrue(LocationSnoozes.isTakeVerificationRequired(context))
        assertEquals("Home", LocationSnoozes.configuredPlace(context)?.name)
        assertEquals(1, LocationSnoozes.places(context).size)

        val updated = SavedPlace("place-2", "Office", 40.7128, -74.0060, 200, "")
        LocationSnoozes.saveConfiguredPlace(context, updated)
        assertEquals(1, LocationSnoozes.places(context).size)
        assertEquals("Office", LocationSnoozes.configuredPlace(context)?.name)

        LocationSnoozes.removeConfiguredPlace(context)
        assertNull(LocationSnoozes.configuredPlace(context))
        assertFalse(LocationSnoozes.isTakeVerificationRequired(context))
    }

    @Test
    fun evaluateLocationFix_inRangeAndTooFar() {
        val nowNanos = 1_000_000_000_000L
        val nowMs = 1_700_000_000_000L

        val insideFix = makeFix(51.5002, -0.1200, accuracy = 15f, elapsedNanos = nowNanos - 5_000_000_000L, timeMs = nowMs - 5_000L)
        val inRange = LocationSnoozes.evaluateLocationFix(homePlace, insideFix, nowNanos, nowMs)
        assertTrue(inRange is LocationCheckResult.InRange)
        assertTrue((inRange as LocationCheckResult.InRange).distanceMeters <= homePlace.radiusMeters)

        val outsideFix = makeFix(51.5100, -0.1200, accuracy = 15f, elapsedNanos = nowNanos - 5_000_000_000L, timeMs = nowMs - 5_000L)
        val tooFar = LocationSnoozes.evaluateLocationFix(homePlace, outsideFix, nowNanos, nowMs)
        assertTrue(tooFar is LocationCheckResult.TooFar)
        assertTrue((tooFar as LocationCheckResult.TooFar).distanceMeters > homePlace.radiusMeters)
    }

    @Test
    fun evaluateLocationFix_rejectsNullStaleAndInaccurateFixes() {
        val nowNanos = 1_000_000_000_000L
        val nowMs = 1_700_000_000_000L

        val noFix = LocationSnoozes.evaluateLocationFix(homePlace, null, nowNanos, nowMs)
        assertEquals(LocationUnavailableReason.NO_FIX, (noFix as LocationCheckResult.Unavailable).reason)

        val staleFix = makeFix(
            51.5000, -0.1200, accuracy = 10f,
            elapsedNanos = nowNanos - (LocationSnoozes.MAX_FIX_AGE_MS + 5_000L) * 1_000_000L,
            timeMs = nowMs - LocationSnoozes.MAX_FIX_AGE_MS - 5_000L
        )
        val staleResult = LocationSnoozes.evaluateLocationFix(homePlace, staleFix, nowNanos, nowMs)
        assertEquals(LocationUnavailableReason.STALE_FIX, (staleResult as LocationCheckResult.Unavailable).reason)

        val inaccurateFix = makeFix(
            51.5000, -0.1200, accuracy = LocationSnoozes.MAX_ACCURACY_METERS + 50f,
            elapsedNanos = nowNanos - 2_000_000_000L,
            timeMs = nowMs - 2_000L
        )
        val inaccurateResult = LocationSnoozes.evaluateLocationFix(homePlace, inaccurateFix, nowNanos, nowMs)
        assertEquals(LocationUnavailableReason.INACCURATE_FIX, (inaccurateResult as LocationCheckResult.Unavailable).reason)
    }

    @Test
    fun verifyCurrentLocation_reportsPermissionMissingAndServicesOff() = runBlocking {
        LocationSnoozes.setEnabled(context, true)
        LocationSnoozes.saveConfiguredPlace(context, homePlace)

        val noPerm = LocationSnoozes.verifyCurrentLocation(context)
        assertEquals(LocationUnavailableReason.PERMISSION_MISSING, (noPerm as LocationCheckResult.Unavailable).reason)

        shadowOf(context).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
        val locationManager = context.getSystemService(LocationManager::class.java)
        shadowOf(locationManager).setLocationEnabled(false)

        val servicesOff = LocationSnoozes.verifyCurrentLocation(context)
        assertEquals(LocationUnavailableReason.SERVICES_OFF, (servicesOff as LocationCheckResult.Unavailable).reason)
    }

    @Test
    fun legacyLocationSnoozeRestorePreservesFallbackTimerAndIgnoresArrival() {
        val snooze = LocationSnooze("legacy-1", "old-place", listOf("pending-dose"), System.currentTimeMillis() + 300_000L)
        assertTrue(LocationSnoozes.seedLegacySnoozeForTest(context, snooze))
        val original = checkNotNull(shadowOf(manager).nextScheduledAlarm)
        manager.cancel(checkNotNull(original.operation))

        LocationSnoozes.restore(context)

        assertEquals(snooze.deadline, shadowOf(manager).nextScheduledAlarm?.triggerAtMs)
        assertNull(LocationSnoozes.claim(context, arrival(snooze)))
        assertEquals(snooze, LocationSnoozes.claim(context, timeout(snooze)))
        assertEquals(listOf("pending-dose"), LocationSnoozes.claimedEntries(context, snooze.id))

        LocationSnoozes.cancelEntry(context, "pending-dose")
        assertTrue(LocationSnoozes.activeEntryIds(context).isEmpty())
        assertNull(shadowOf(manager).nextScheduledAlarm)
    }

    @Test
    fun perAlertSnoozeReplacesOnlyOverlappingEntriesAndClaimsOnce() {
        val deadline = System.currentTimeMillis() + 300_000L
        val first = checkNotNull(LocationSnoozes.scheduleAlert(context, listOf("one", "two"), deadline, null))
        val second = checkNotNull(LocationSnoozes.scheduleAlert(context, listOf("one"), deadline + 60_000L, null))
        LocationSnoozes.restore(context)
        assertEquals(listOf("two"), LocationSnoozes.claim(context, timeout(first))?.entryIds)
        assertEquals(second, LocationSnoozes.claim(context, timeout(second)))
        assertNull(LocationSnoozes.claim(context, timeout(second)))
        LocationSnoozes.finish(context, second.id)
        assertNull(LocationSnoozes.claim(context, timeout(second)))
    }

    @Test
    fun arrivalAndFallbackShareOneClaimAndRequireSavedPlaceRevision() {
        LocationSnoozes.saveConfiguredPlace(context, homePlace)
        val place = checkNotNull(LocationSnoozes.configuredPlace(context))
        val deadline = System.currentTimeMillis() + 300_000L
        val snooze = checkNotNull(LocationSnoozes.scheduleAlert(context, listOf("arrival"), deadline, place))
        val event = arrival(snooze).putExtra("place_revision", place.revision)
        assertNull(LocationSnoozes.claim(context, event))
        shadowOf(context).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        shadowOf(context.getSystemService(LocationManager::class.java)).setLocationEnabled(true)
        assertNull(LocationSnoozes.claim(context, arrival(snooze).putExtra("place_revision", "old")))
        assertEquals(snooze, LocationSnoozes.claim(context, event))
        assertNull(LocationSnoozes.claim(context, timeout(snooze)))
        LocationSnoozes.finish(context, snooze.id)
        assertNull(LocationSnoozes.claim(context, event))
    }

    @Test
    fun explicitTimeRejectsPastAndCurrentWithoutRollingToTomorrow() {
        val zone = java.time.ZoneId.of("America/New_York")
        val today = java.time.LocalDate.of(2026, 12, 27)
        val now = today.atTime(19, 37, 20).atZone(zone).toInstant().toEpochMilli()

        // Earlier time today must be rejected, never rolled into tomorrow.
        assertNull(
            com.example.dosezy.notifications.SnoozeChooserActivity.resolveTodayTimeMillis(
                date = today,
                time = java.time.LocalTime.of(19, 30),
                zone = zone,
                nowMillis = now
            )
        )
        // Current minute (19:37:00 <= 19:37:20) must be rejected.
        assertNull(
            com.example.dosezy.notifications.SnoozeChooserActivity.resolveTodayTimeMillis(
                date = today,
                time = java.time.LocalTime.of(19, 37),
                zone = zone,
                nowMillis = now
            )
        )
        // Exact next minute (19:38) is accepted.
        val expected = today.atTime(19, 38).atZone(zone).toInstant().toEpochMilli()
        assertEquals(
            expected,
            com.example.dosezy.notifications.SnoozeChooserActivity.resolveTodayTimeMillis(
                date = today,
                time = java.time.LocalTime.of(19, 38),
                zone = zone,
                nowMillis = now
            )
        )
        // Recheck after clock advances to 19:38:00 rejects the previously valid 19:38 choice.
        val advancedNow = today.atTime(19, 38, 0).atZone(zone).toInstant().toEpochMilli()
        assertNull(
            com.example.dosezy.notifications.SnoozeChooserActivity.resolveTodayTimeMillis(
                date = today,
                time = java.time.LocalTime.of(19, 38),
                zone = zone,
                nowMillis = advancedNow
            )
        )
        val tomorrow = today.plusDays(1)
        assertNull(
            com.example.dosezy.notifications.SnoozeChooserActivity.resolveTodayTimeMillis(
                date = tomorrow,
                time = java.time.LocalTime.of(8, 15),
                zone = zone,
                nowMillis = now
            )
        )
        assertNull(
            com.example.dosezy.notifications.SnoozeChooserActivity.resolveTodayTimeMillis(
                date = today,
                time = java.time.LocalTime.of(23, 59),
                zone = zone,
                nowMillis = tomorrow.atStartOfDay(zone).toInstant().toEpochMilli()
            )
        )
    }

    private fun makeFix(
        lat: Double,
        lon: Double,
        accuracy: Float,
        elapsedNanos: Long,
        timeMs: Long
    ): Location = Location(LocationManager.GPS_PROVIDER).apply {
        latitude = lat
        longitude = lon
        this.accuracy = accuracy
        elapsedRealtimeNanos = elapsedNanos
        time = timeMs
    }

    private fun timeout(snooze: LocationSnooze) =
        Intent(LocationSnoozes.ACTION_TIMEOUT, Uri.parse("dozync://location-snooze/${snooze.id}"))

    private fun arrival(snooze: LocationSnooze) =
        Intent(LocationSnoozes.ACTION_ARRIVAL, Uri.parse("dozync://location-snooze/${snooze.id}"))
            .putExtra(LocationManager.KEY_PROXIMITY_ENTERING, true)
}
