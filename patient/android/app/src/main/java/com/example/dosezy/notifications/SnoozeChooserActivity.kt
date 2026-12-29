package com.example.dosezy.notifications

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.room.withTransaction
import com.example.dosezy.R
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.model.MedicationStatus
import com.example.dosezy.data.model.TimeFormat
import com.example.dosezy.notifications.location.LocationSnoozeActivity
import com.example.dosezy.notifications.location.LocationSnoozes
import com.example.dosezy.notifications.location.SavedPlace
import com.example.dosezy.ui.components.GridTimePickerDialog
import com.example.dosezy.ui.theme.DosezyTheme
import com.example.dosezy.ui.theme.dosezyStrongBorder
import com.example.dosezy.widget.DosezyAppWidgetProvider
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class SnoozeChooserActivity : ComponentActivity() {
    companion object {
        private const val ENTRIES = "entries"
        private const val DEFAULT_MINUTES = "default_minutes"
        private const val INITIAL_MODE = "initial_mode"
        const val MODE_DEFAULT = 0
        const val MODE_DATE_TIME = -1
        const val MODE_ARRIVAL = -2
        private const val DATE_TIME = MODE_DATE_TIME
        private const val ARRIVAL = MODE_ARRIVAL

        fun intent(
            context: Context,
            entryIds: List<String>,
            defaultMinutes: Int,
            initialMode: Int = MODE_DEFAULT
        ): Intent =
            Intent(context, SnoozeChooserActivity::class.java).apply {
                putStringArrayListExtra(ENTRIES, ArrayList(entryIds))
                putExtra(DEFAULT_MINUTES, defaultMinutes)
                if (initialMode != MODE_DEFAULT) putExtra(INITIAL_MODE, initialMode)
            }

        /**
         * Returns null when no alarm was safely scheduled, or false for an arrival timer without a fence.
         */
        internal suspend fun scheduleAlertSnooze(
            context: Context,
            ids: List<String>,
            deadline: Long,
            place: SavedPlace?
        ): Boolean? {
            val appContext = context.applicationContext
            val snooze = try {
                withContext(Dispatchers.IO) {
                    val db = DosezyDatabase.getInstance(appContext)
                    db.withTransaction {
                        val entries = ids.mapNotNull { db.scheduleDao().getScheduleEntryById(it) }
                        val user = entries.firstOrNull()?.userId
                        val actionable = entries.filter { entry ->
                            entry.userId == user && (entry.status == MedicationStatus.PENDING || entry.status == MedicationStatus.MISSED) &&
                                db.medicineDao().getMedicineByIdDirect(entry.medicineId)?.isArchived == false
                        }.map { it.entryId }
                        LocationSnoozes.scheduleAlert(appContext, actionable, deadline, place)?.also {
                            val manager = appContext.getSystemService(NotificationManager::class.java)
                            actionable.forEach { id -> runCatching { manager?.cancel(id.hashCode()) } }
                        }
                    }
                }
            } catch (_: Exception) {
                null
            } ?: return null

            if (!AlarmActivity.stopActiveAlarmIfMatches(snooze.entryIds) && !AlarmActivity.hasActiveAlarm()) {
                AlarmAudioPlayer.stop()
            }
            return withContext(Dispatchers.IO) {
                val scheduler = AlarmScheduler(appContext)
                snooze.entryIds.forEach { id ->
                    runCatching { scheduler.cancelSnooze(id, cancelLocation = false) }
                    runCatching { scheduler.cancelNagging(id) }
                    runCatching { scheduler.cancelIntakeSafeguardAlarm(id) }
                }
                runCatching { IntakeSafeguardManager.reconcileCountdown(appContext, snooze.entryIds) }
                val monitoring = place == null || LocationSnoozes.monitorArrival(appContext, snooze.id)
                runCatching { DosezyAppWidgetProvider.updateAppWidgetsImmediate(appContext) }
                monitoring
            }
        }

        /** Resolve an exact local minute on the day the chooser opened, strictly after now. */
        internal fun resolveTodayTimeMillis(
            date: LocalDate,
            time: LocalTime,
            zone: ZoneId = ZoneId.systemDefault(),
            nowMillis: Long = System.currentTimeMillis()
        ): Long? {
            val now = Instant.ofEpochMilli(nowMillis).atZone(zone)
            if (date != now.toLocalDate()) return null
            val selected = date.atTime(time.hour, time.minute)
            if (!selected.isAfter(now.toLocalDateTime())) return null
            return zone.rules.getValidOffsets(selected)
                .map { selected.toInstant(it).toEpochMilli() }
                .filter { it > nowMillis }
                .minOrNull()
        }
    }

    private var refresh by mutableIntStateOf(0)

    override fun onResume() {
        super.onResume()
        refresh++
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val ids = intent.getStringArrayListExtra(ENTRIES).orEmpty().filter(String::isNotBlank).distinct()
        if (ids.isEmpty()) {
            finish()
            return
        }
        val default = intent.getIntExtra(DEFAULT_MINUTES, 10).takeIf { it > 0 } ?: 10
        val initialMode = intent.getIntExtra(INITIAL_MODE, MODE_DEFAULT)
        setContent {
            val dark = when (getSharedPreferences("app_prefs", Context.MODE_PRIVATE).getString("theme", "system")) {
                "dark" -> true
                "light" -> false
                else -> isSystemInDarkTheme()
            }
            val preferences by produceState<Pair<Int, TimeFormat>?>(null, ids) {
                value = withContext(Dispatchers.IO) {
                    val database = DosezyDatabase.getInstance(applicationContext)
                    val profileId = database.scheduleDao().getScheduleEntryById(ids.first())?.userId
                    val user = profileId?.let { database.userDao().getUserByIdDirect(it) }
                    (user?.snoozeDuration?.takeIf { it > 0 } ?: default) to (user?.timeFormat ?: TimeFormat.SYSTEM)
                }
            }
            DosezyTheme(darkTheme = dark) {
                var busy by remember { mutableStateOf(false) }
                BackHandler(enabled = busy) {}
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .safeDrawingPadding()
                        .clickable(
                            indication = null,
                            interactionSource = remember { MutableInteractionSource() }
                        ) {
                            if (!busy) finish()
                        }
                        .padding(horizontal = 20.dp, vertical = 24.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(
                                indication = null,
                                interactionSource = remember { MutableInteractionSource() }
                            ) {},
                        shape = RoundedCornerShape(24.dp),
                        color = MaterialTheme.colorScheme.surface,
                        contentColor = MaterialTheme.colorScheme.onSurface,
                        tonalElevation = 6.dp,
                        shadowElevation = 8.dp,
                        border = dosezyStrongBorder()
                    ) {
                        val options = preferences
                        if (options != null) {
                            Chooser(
                                ids = ids,
                                default = options.first,
                                initialMode = initialMode,
                                timeFormat = options.second,
                                busy = busy,
                                onBusyChange = { busy = it }
                            )
                        } else {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(32.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                CircularProgressIndicator()
                            }
                        }
                    }
                }
            }
        }
    }

    @Composable
    private fun Chooser(
        ids: List<String>,
        default: Int,
        initialMode: Int,
        timeFormat: TimeFormat,
        busy: Boolean,
        onBusyChange: (Boolean) -> Unit
    ) {
        val scope = rememberCoroutineScope()
        var selected by rememberSaveable {
            mutableIntStateOf(
                when (initialMode) {
                    ARRIVAL -> ARRIVAL
                    else -> default
                }
            )
        }
        var showTimePicker by rememberSaveable { mutableStateOf(initialMode == DATE_TIME) }
        val chooserDay by rememberSaveable { mutableStateOf(LocalDate.now().toEpochDay()) }
        var pickerError by rememberSaveable { mutableStateOf<String?>(null) }
        var submitting by remember { mutableStateOf(false) }
        var failed by rememberSaveable { mutableStateOf(false) }

        val selectedDate = LocalDate.ofEpochDay(chooserDay)
        val choices = remember(default) { (listOf(5, 10, 15, 20, 30) + default).distinct().sorted() }
        val place = remember(refresh) { LocationSnoozes.configuredPlace(this) }
        val precise = remember(refresh) { LocationSnoozes.hasPreciseLocation(this) }
        val background = remember(refresh) { LocationSnoozes.hasBackgroundLocation(this) }
        val services = remember(refresh) { LocationSnoozes.locationAvailable(this) }
        val foregroundRequest = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
            refresh++
        }
        val backgroundRequest = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
            refresh++
        }

        fun submitSnooze(deadline: Long, arrival: SavedPlace?, fromPicker: Boolean) {
            if (submitting) return
            submitting = true
            onBusyChange(true)
            failed = false
            pickerError = null
            scope.launch {
                val result = withContext(NonCancellable) { schedule(ids, deadline, arrival) }
                if (result == null) {
                    submitting = false
                    onBusyChange(false)
                    if (fromPicker) {
                        pickerError = getString(R.string.snooze_schedule_failed)
                    } else {
                        failed = true
                    }
                } else {
                    val message = if (result) getString(R.string.snooze_scheduled)
                    else getString(R.string.snooze_arrival_fallback_only, LocationSnoozes.ARRIVAL_FALLBACK_MINUTES)
                    Toast.makeText(this@SnoozeChooserActivity, message, Toast.LENGTH_SHORT).show()
                    finish()
                }
            }
        }

        if (showTimePicker) {
            val initialTime = remember {
                val suggested = java.time.LocalDateTime.now().plusMinutes(default.toLong())
                if (suggested.toLocalDate() == selectedDate) suggested.toLocalTime()
                else LocalTime.of(23, 59)
            }
            val timeError = stringResource(R.string.snooze_future_required)
            GridTimePickerDialog(
                initialTime = initialTime,
                timeFormat = timeFormat,
                validateTime = { time -> timeError.takeIf { resolveTodayTimeMillis(selectedDate, time) == null } },
                confirmEnabled = !busy,
                submissionError = pickerError,
                onTimeSelected = { time ->
                    val deadline = resolveTodayTimeMillis(selectedDate, time)
                    if (deadline == null) pickerError = timeError
                    else submitSnooze(deadline, arrival = null, fromPicker = true)
                },
                onDismiss = {
                    if (!submitting) {
                        if (initialMode == DATE_TIME) finish()
                        else showTimePicker = false
                    }
                }
            )
            return
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = stringResource(R.string.snooze_choose_title),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.semantics { heading() }
            )

            Column(Modifier.selectableGroup()) {
                choices.forEach { minutes ->
                    val title = stringResource(
                        if (minutes == default) R.string.snooze_choice_default else R.string.minutes_format,
                        minutes
                    )
                    Choice(title, selected == minutes, !busy) {
                        selected = minutes
                        failed = false
                    }
                }
                Choice(stringResource(R.string.snooze_choice_datetime), false, !busy) {
                    pickerError = null
                    showTimePicker = true
                }
                Choice(stringResource(R.string.snooze_choice_arrival), selected == ARRIVAL, !busy) {
                    selected = ARRIVAL
                    failed = false
                }
            }

            if (selected == ARRIVAL) {
                if (place != null) {
                    Text(
                        text = stringResource(R.string.snooze_arrival_place, place.name),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
                Text(
                    text = stringResource(R.string.snooze_arrival_fallback, LocationSnoozes.ARRIVAL_FALLBACK_MINUTES),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                when {
                    place == null -> {
                        Text(
                            text = stringResource(R.string.snooze_arrival_no_place),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        OutlinedButton(
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                startActivity(LocationSnoozeActivity.settings(this@SnoozeChooserActivity))
                            }
                        ) { Text(stringResource(R.string.location_open_settings_link)) }
                    }
                    !precise -> {
                        Text(
                            text = stringResource(R.string.snooze_arrival_precise),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        OutlinedButton(
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                foregroundRequest.launch(
                                    arrayOf(
                                        Manifest.permission.ACCESS_FINE_LOCATION,
                                        Manifest.permission.ACCESS_COARSE_LOCATION
                                    )
                                )
                            }
                        ) { Text(stringResource(R.string.location_allow_precise)) }
                        OutlinedButton(
                            modifier = Modifier.fillMaxWidth(),
                            onClick = ::openAppSettings
                        ) { Text(stringResource(R.string.location_open_permission_settings)) }
                    }
                    !background -> {
                        Text(
                            text = stringResource(R.string.snooze_arrival_background),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        OutlinedButton(
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                if (Build.VERSION.SDK_INT == 29) {
                                    backgroundRequest.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                                } else {
                                    openAppSettings()
                                }
                            }
                        ) { Text(stringResource(R.string.snooze_allow_background)) }
                    }
                    !services -> {
                        Text(
                            text = stringResource(R.string.snooze_arrival_services),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        OutlinedButton(
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
                            }
                        ) { Text(stringResource(R.string.location_open_services)) }
                    }
                }
            }

            if (failed) {
                Text(
                    text = stringResource(R.string.snooze_schedule_failed),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error
                )
            }

            val canSubmit = when (selected) {
                ARRIVAL -> place != null && precise && background && services
                else -> true
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                OutlinedButton(
                    modifier = Modifier.weight(1f),
                    enabled = !busy,
                    onClick = { finish() }
                ) {
                    Text(stringResource(R.string.cancel))
                }
                Button(
                    modifier = Modifier.weight(1f),
                    enabled = !busy && canSubmit,
                    onClick = {
                        val now = System.currentTimeMillis()
                        val deadline = when (selected) {
                            ARRIVAL -> now + TimeUnit.MINUTES.toMillis(LocationSnoozes.ARRIVAL_FALLBACK_MINUTES.toLong())
                            else -> now + TimeUnit.MINUTES.toMillis(selected.toLong())
                        }
                        val arrival = place.takeIf { selected == ARRIVAL }
                        if (selected == ARRIVAL && (arrival == null || !LocationSnoozes.canMonitorArrival(this@SnoozeChooserActivity))) {
                            refresh++
                            return@Button
                        }
                        submitSnooze(deadline, arrival, fromPicker = false)
                    }
                ) {
                    Text(stringResource(R.string.snooze_choose_title))
                }
            }
        }
    }

    private fun openAppSettings() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }

    /** Returns null when no alarm was safely scheduled, or false for an arrival timer without a fence. */
    private suspend fun schedule(ids: List<String>, deadline: Long, place: SavedPlace?): Boolean? =
        scheduleAlertSnooze(applicationContext, ids, deadline, place)
}

@Composable
private fun Choice(title: String, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .selectable(
                selected = selected,
                enabled = enabled,
                role = Role.RadioButton,
                onClick = onClick
            )
            .padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        RadioButton(selected = selected, onClick = null, enabled = enabled)
        Text(
            text = title,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface
        )
    }
}
