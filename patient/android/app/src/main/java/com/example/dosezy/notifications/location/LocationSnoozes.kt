package com.example.dosezy.notifications.location

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import com.example.dosezy.R
import com.example.dosezy.notifications.MedicineAlarmReceiver
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.math.roundToInt

data class SavedPlace(
    val id: String,
    val name: String,
    val latitude: Double,
    val longitude: Double,
    val radiusMeters: Int,
    val revision: String
)

data class LocationSnooze(
    val id: String,
    val placeId: String,
    val entryIds: List<String>,
    val deadline: Long
)

enum class LocationUnavailableReason {
    PERMISSION_MISSING,
    SERVICES_OFF,
    NO_FIX,
    STALE_FIX,
    INACCURATE_FIX
}

sealed class LocationCheckResult {
    abstract val place: SavedPlace

    data class InRange(
        override val place: SavedPlace,
        val distanceMeters: Int,
        val accuracyMeters: Int
    ) : LocationCheckResult()

    data class TooFar(
        override val place: SavedPlace,
        val distanceMeters: Int,
        val accuracyMeters: Int
    ) : LocationCheckResult()

    data class Unavailable(
        override val place: SavedPlace,
        val reason: LocationUnavailableReason
    ) : LocationCheckResult()
}

object LocationSnoozes {
    const val ACTION_ARRIVAL = "com.nickvboy.dozync.LOCATION_SNOOZE_ARRIVAL"
    const val ACTION_TIMEOUT = "com.nickvboy.dozync.LOCATION_SNOOZE_TIMEOUT"
    const val MIN_RADIUS_METERS = 50
    const val MAX_RADIUS_METERS = 2000
    const val DEFAULT_RADIUS_METERS = 200
    const val MAX_FIX_AGE_MS = 60_000L
    const val MAX_ACCURACY_METERS = 100f
    const val LOCATION_TIMEOUT_MS = 10_000L

    private const val PREFS = "location_snoozes"
    private const val ACTIVE = "active_"
    private val delivering = mutableSetOf<String>()

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun enabled(context: Context) = prefs(context).getBoolean("enabled", false)

    @Synchronized
    fun setEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean("enabled", enabled).apply()
    }

    fun hasPreciseLocation(context: Context) =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    fun locationAvailable(context: Context) = context.getSystemService(LocationManager::class.java)
        ?.let(LocationManagerCompat::isLocationEnabled) == true

    fun configuredPlace(context: Context): SavedPlace? = places(context).firstOrNull()

    fun isTakeVerificationRequired(context: Context): Boolean =
        enabled(context) && configuredPlace(context) != null

    fun isPermissionSetupComplete(context: Context): Boolean =
        enabled(context) && hasPreciseLocation(context) && configuredPlace(context) != null

    // Location-based snooze is superseded by Mark as Taken verification.
    fun offerAvailable(@Suppress("UNUSED_PARAMETER") context: Context): Boolean = false

    fun places(context: Context): List<SavedPlace> {
        val values = JSONArray(prefs(context).getString("places", "[]"))
        return List(values.length()) { index ->
            val place = values.getJSONObject(index)
            SavedPlace(
                place.getString("id"), place.getString("name"), place.getDouble("lat"),
                place.getDouble("lon"), place.getInt("radius"), place.getString("revision")
            )
        }.sortedBy { it.name.lowercase() }
    }

    @Synchronized
    fun saveConfiguredPlace(context: Context, place: SavedPlace) {
        require(place.radiusMeters in MIN_RADIUS_METERS..MAX_RADIUS_METERS)
        val normalized = place.copy(
            id = place.id.ifBlank { UUID.randomUUID().toString() },
            revision = UUID.randomUUID().toString()
        )
        writePlaces(context, listOf(normalized))
    }

    @Synchronized
    fun removeConfiguredPlace(context: Context) {
        writePlaces(context, emptyList())
    }

    private fun writePlaces(context: Context, places: List<SavedPlace>) {
        val values = JSONArray()
        places.forEach { place ->
            values.put(
                JSONObject().put("id", place.id).put("name", place.name)
                    .put("lat", place.latitude).put("lon", place.longitude)
                    .put("radius", place.radiusMeters).put("revision", place.revision)
            )
        }
        prefs(context).edit().putString("places", values.toString()).apply()
    }

    fun evaluateLocationFix(
        place: SavedPlace,
        fix: Location?,
        nowElapsedNanos: Long = SystemClock.elapsedRealtimeNanos(),
        nowWallMs: Long = System.currentTimeMillis()
    ): LocationCheckResult {
        if (fix == null) {
            return LocationCheckResult.Unavailable(place, LocationUnavailableReason.NO_FIX)
        }
        val ageMs = when {
            fix.elapsedRealtimeNanos > 0L && nowElapsedNanos > 0L ->
                (nowElapsedNanos - fix.elapsedRealtimeNanos) / 1_000_000L
            fix.time > 0L -> nowWallMs - fix.time
            else -> Long.MAX_VALUE
        }
        if (ageMs > MAX_FIX_AGE_MS || ageMs < -MAX_FIX_AGE_MS) {
            return LocationCheckResult.Unavailable(place, LocationUnavailableReason.STALE_FIX)
        }
        if (!fix.hasAccuracy() || fix.accuracy <= 0f || fix.accuracy > MAX_ACCURACY_METERS) {
            return LocationCheckResult.Unavailable(place, LocationUnavailableReason.INACCURATE_FIX)
        }
        val results = FloatArray(1)
        Location.distanceBetween(fix.latitude, fix.longitude, place.latitude, place.longitude, results)
        val distanceMeters = results[0].roundToInt()
        val accuracyMeters = fix.accuracy.roundToInt()
        return if (distanceMeters <= place.radiusMeters) {
            LocationCheckResult.InRange(place, distanceMeters, accuracyMeters)
        } else {
            LocationCheckResult.TooFar(place, distanceMeters, accuracyMeters)
        }
    }

    suspend fun verifyCurrentLocation(
        context: Context,
        timeoutMs: Long = LOCATION_TIMEOUT_MS
    ): LocationCheckResult? {
        val place = configuredPlace(context) ?: return null
        if (!hasPreciseLocation(context)) {
            return LocationCheckResult.Unavailable(place, LocationUnavailableReason.PERMISSION_MISSING)
        }
        if (!locationAvailable(context)) {
            return LocationCheckResult.Unavailable(place, LocationUnavailableReason.SERVICES_OFF)
        }
        val fix = captureFreshLocation(context, timeoutMs)
        return evaluateLocationFix(place, fix)
    }

    @SuppressLint("MissingPermission")
    suspend fun captureFreshLocation(context: Context, timeoutMs: Long = LOCATION_TIMEOUT_MS): Location? =
        withTimeoutOrNull(timeoutMs) {
            val manager = context.getSystemService(LocationManager::class.java) ?: return@withTimeoutOrNull null
            val provider = when {
                runCatching { manager.isProviderEnabled(LocationManager.GPS_PROVIDER) }.getOrDefault(false) ->
                    LocationManager.GPS_PROVIDER
                Build.VERSION.SDK_INT >= 31 &&
                    runCatching { manager.isProviderEnabled(LocationManager.FUSED_PROVIDER) }.getOrDefault(false) ->
                    LocationManager.FUSED_PROVIDER
                runCatching { manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER) }.getOrDefault(false) ->
                    LocationManager.NETWORK_PROVIDER
                else -> return@withTimeoutOrNull null
            }
            suspendCancellableCoroutine { continuation ->
                val cancellation = androidx.core.os.CancellationSignal()
                continuation.invokeOnCancellation { cancellation.cancel() }
                try {
                    LocationManagerCompat.getCurrentLocation(
                        manager,
                        provider,
                        cancellation,
                        ContextCompat.getMainExecutor(context)
                    ) { location ->
                        if (continuation.isActive) continuation.resume(location)
                    }
                } catch (_: RuntimeException) {
                    if (continuation.isActive) continuation.resume(null)
                }
            }
        }

    fun formatInRangeMessage(
        context: Context,
        result: LocationCheckResult.InRange,
        scheduledTimeText: String
    ): String {
        val base = context.getString(
            R.string.location_take_in_range_message,
            result.place.name,
            result.distanceMeters,
            result.place.radiusMeters
        )
        return if (scheduledTimeText.isNotBlank()) {
            context.getString(R.string.location_take_with_schedule, base, scheduledTimeText)
        } else {
            base
        }
    }

    // --- Legacy location snooze recovery (ensures no existing reminder is lost across upgrades) ---

    private fun read(context: Context, id: String): LocationSnooze? {
        val raw = prefs(context).getString(ACTIVE + id, null) ?: return null
        val value = JSONObject(raw)
        val ids = value.getJSONArray("entries")
        return LocationSnooze(
            id, value.getString("place"), List(ids.length()) { ids.getString(it) },
            value.getLong("deadline")
        )
    }

    private fun active(context: Context) = prefs(context).all.keys
        .filter { it.startsWith(ACTIVE) }.mapNotNull { read(context, it.removePrefix(ACTIVE)) }

    private fun persist(context: Context, snooze: LocationSnooze): Boolean =
        prefs(context).edit().putString(
            ACTIVE + snooze.id,
            JSONObject().put("place", snooze.placeId).put("entries", JSONArray(snooze.entryIds))
                .put("deadline", snooze.deadline).toString()
        ).commit()

    @Synchronized
    fun activeEntryIds(context: Context): Set<String> = active(context).flatMap { it.entryIds }.toSet()

    @Synchronized
    internal fun seedLegacySnoozeForTest(context: Context, snooze: LocationSnooze): Boolean {
        if (!armTimer(context, snooze)) return false
        return persist(context, snooze)
    }

    @Synchronized
    fun cancelEntry(context: Context, entryId: String) {
        if (!prefs(context).all.keys.any { it.startsWith(ACTIVE) }) return
        active(context).forEach { removeEntries(context, it, setOf(entryId)) }
    }

    private fun removeEntries(context: Context, snooze: LocationSnooze, ids: Set<String>) {
        val remaining = snooze.entryIds.filterNot { it in ids }
        if (remaining.isEmpty()) finish(context, snooze.id)
        else if (remaining.size != snooze.entryIds.size) {
            persist(context, snooze.copy(entryIds = remaining))
        }
    }

    @Synchronized
    fun restore(context: Context) {
        active(context).forEach { snooze ->
            // Disarm any legacy proximity alert fence while keeping the fallback timer armed
            // so no previously snoozed reminder is ever lost.
            disarmFence(context, snooze.id)
            if (snooze.id !in delivering) {
                armTimer(context, snooze)
            }
        }
    }

    @Synchronized
    fun claim(context: Context, intent: Intent): LocationSnooze? {
        val id = intent.data?.lastPathSegment ?: return null
        if (intent.action == ACTION_ARRIVAL) {
            disarmFence(context, id)
            return null
        }
        if (intent.action != ACTION_TIMEOUT) return null
        val snooze = read(context, id) ?: return null
        return snooze.takeIf { delivering.add(id) }
    }

    @Synchronized
    fun claimedEntries(context: Context, id: String): List<String> =
        if (id in delivering) read(context, id)?.entryIds.orEmpty() else emptyList()

    @Synchronized
    fun finish(context: Context, id: String) {
        prefs(context).edit().remove(ACTIVE + id).commit()
        delivering.remove(id)
        disarmTimer(context, id)
        disarmFence(context, id)
    }

    private fun eventIntent(context: Context, id: String, action: String) =
        Intent(context, MedicineAlarmReceiver::class.java).apply {
            this.action = action
            data = Uri.Builder().scheme("dozync").authority("location-snooze").appendPath(id).build()
        }

    private fun timer(context: Context, id: String, flags: Int, exact: Boolean): PendingIntent? {
        val intent = eventIntent(context, id, ACTION_TIMEOUT)
        if (exact) intent.data = intent.data?.buildUpon()?.authority("location-snooze-exact")?.build()
        return PendingIntent.getBroadcast(context, 0, intent, flags or PendingIntent.FLAG_IMMUTABLE)
    }

    @Synchronized
    fun retry(context: Context, id: String) {
        delivering.remove(id)
        read(context, id)?.let { snooze ->
            armTimer(context, snooze, System.currentTimeMillis() + TimeUnit.MINUTES.toMillis(1))
        }
    }

    private fun armTimer(context: Context, snooze: LocationSnooze, earliest: Long = System.currentTimeMillis()): Boolean {
        val manager = context.getSystemService(AlarmManager::class.java) ?: return false
        val trigger = snooze.deadline.coerceAtLeast(earliest)
        val fallback = timer(context, snooze.id, PendingIntent.FLAG_UPDATE_CURRENT, exact = false) ?: return false
        try {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, fallback)
        } catch (exception: RuntimeException) {
            Log.w("LocationSnoozes", "Could not schedule legacy fallback reminder", exception)
            return false
        }
        if (Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms()) {
            val exact = timer(context, snooze.id, PendingIntent.FLAG_UPDATE_CURRENT, exact = true)
            if (exact != null) {
                try {
                    manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, exact)
                } catch (exception: RuntimeException) {
                    exact.cancel()
                    Log.w("LocationSnoozes", "Exact legacy fallback unavailable; keeping inexact timer", exception)
                }
            }
        }
        return true
    }

    private fun disarmTimer(context: Context, id: String) {
        val manager = context.getSystemService(AlarmManager::class.java)
        listOf(false, true).forEach { exact ->
            val pending = timer(context, id, PendingIntent.FLAG_NO_CREATE, exact)
            if (pending != null) {
                manager?.cancel(pending)
                pending.cancel()
            }
        }
    }

    private fun fenceFlags() = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0

    @Suppress("DEPRECATION")
    private fun disarmFence(context: Context, id: String) {
        val pending = PendingIntent.getBroadcast(
            context, 0, eventIntent(context, id, ACTION_ARRIVAL), fenceFlags() or PendingIntent.FLAG_NO_CREATE
        ) ?: return
        try {
            context.getSystemService(LocationManager::class.java)?.removeProximityAlert(pending)
        } catch (_: RuntimeException) {
            // Revoking location can also prevent removal. Cancel the token so it cannot deliver.
        }
        pending.cancel()
    }
}
