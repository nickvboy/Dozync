package com.example.dosezy.notifications

import android.Manifest
import android.app.DatePickerDialog
import android.app.NotificationManager
import android.app.TimePickerDialog
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.format.DateFormat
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
import com.example.dosezy.notifications.location.LocationSnoozeActivity
import com.example.dosezy.notifications.location.LocationSnoozes
import com.example.dosezy.notifications.location.SavedPlace
import com.example.dosezy.ui.theme.DosezyTheme
import com.example.dosezy.ui.theme.dosezyStrongBorder
import com.example.dosezy.widget.DosezyAppWidgetProvider
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.util.Date
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class SnoozeChooserActivity : ComponentActivity() {
    companion object {
        private const val ENTRIES = "entries"
        private const val DEFAULT_MINUTES = "default_minutes"
        private const val DATE_TIME = -1
        private const val ARRIVAL = -2

        fun intent(context: Context, entryIds: List<String>, defaultMinutes: Int): Intent =
            Intent(context, SnoozeChooserActivity::class.java).apply {
                putStringArrayListExtra(ENTRIES, ArrayList(entryIds))
                putExtra(DEFAULT_MINUTES, defaultMinutes)
            }

        /**
         * Resolves an explicit date + exact minute to epoch millis strictly in the future.
         * Never silently rolls an earlier time into tomorrow; returns null if <= [nowMillis].
         */
        internal fun resolveExplicitDateTimeMillis(
            date: LocalDate,
            time: LocalTime,
            zone: ZoneId = ZoneId.systemDefault(),
            nowMillis: Long = System.currentTimeMillis()
        ): Long? {
            val epoch = date.atTime(time.hour, time.minute).atZone(zone).toInstant().toEpochMilli()
            return epoch.takeIf { it > nowMillis }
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
        setContent {
            val dark = when (getSharedPreferences("app_prefs", Context.MODE_PRIVATE).getString("theme", "system")) {
                "dark" -> true
                "light" -> false
                else -> isSystemInDarkTheme()
            }
            val savedDefault by produceState<Int?>(null, ids) {
                value = withContext(Dispatchers.IO) {
                    val database = DosezyDatabase.getInstance(applicationContext)
                    val profileId = database.scheduleDao().getScheduleEntryById(ids.first())?.userId
                    profileId?.let { database.userDao().getUserByIdDirect(it)?.snoozeDuration }
                        ?.takeIf { it > 0 } ?: default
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
                        val minutes = savedDefault
                        if (minutes != null) {
                            Chooser(
                                ids = ids,
                                default = minutes,
                                dark = dark,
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
        dark: Boolean,
        busy: Boolean,
        onBusyChange: (Boolean) -> Unit
    ) {
        val scope = rememberCoroutineScope()
        var selected by rememberSaveable { mutableIntStateOf(default) }
        var selectedDateEpochDay by rememberSaveable { mutableStateOf(LocalDate.now().toEpochDay()) }
        var pickedHour by rememberSaveable { mutableStateOf<Int?>(null) }
        var pickedMinute by rememberSaveable { mutableStateOf<Int?>(null) }
        var pastTimeError by rememberSaveable { mutableStateOf(false) }
        var failed by rememberSaveable { mutableStateOf(false) }

        val selectedDate = LocalDate.ofEpochDay(selectedDateEpochDay)
        val pickedTime = if (pickedHour != null && pickedMinute != null) {
            LocalTime.of(pickedHour!!, pickedMinute!!)
        } else null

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

        val launchTimePicker = {
            pickTimeOnly(pickedTime, default, dark) { hour, minute ->
                pickedHour = hour
                pickedMinute = minute
                val valid = resolveExplicitDateTimeMillis(selectedDate, LocalTime.of(hour, minute)) != null
                pastTimeError = !valid
                failed = false
            }
        }

        val launchDatePicker = {
            pickDateOnly(selectedDate, dark) { date ->
                selectedDateEpochDay = date.toEpochDay()
                pickedTime?.let { t ->
                    pastTimeError = resolveExplicitDateTimeMillis(date, t) == null
                }
                failed = false
            }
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
                        pastTimeError = false
                        failed = false
                    }
                }
                Choice(stringResource(R.string.snooze_choice_datetime), selected == DATE_TIME, !busy) {
                    selected = DATE_TIME
                    failed = false
                    if (pickedTime == null) {
                        launchTimePicker()
                    } else {
                        pastTimeError = resolveExplicitDateTimeMillis(selectedDate, pickedTime) == null
                    }
                }
                Choice(stringResource(R.string.snooze_choice_arrival), selected == ARRIVAL, !busy) {
                    selected = ARRIVAL
                    pastTimeError = false
                    failed = false
                }
            }

            if (selected == DATE_TIME) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedButton(
                        modifier = Modifier.weight(1f),
                        enabled = !busy,
                        onClick = launchTimePicker
                    ) {
                        Text(
                            pickedTime?.let { formatTimeOnly(selectedDate, it) }
                                ?: stringResource(R.string.snooze_choose_datetime)
                        )
                    }
                    OutlinedButton(
                        enabled = !busy,
                        onClick = launchDatePicker
                    ) {
                        Text(formatDateLabel(selectedDate))
                    }
                }
                if (pastTimeError || (pickedTime != null && resolveExplicitDateTimeMillis(selectedDate, pickedTime) == null)) {
                    Text(
                        text = stringResource(R.string.snooze_future_required),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error
                    )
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
                DATE_TIME -> pickedTime != null && !pastTimeError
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
                            DATE_TIME -> {
                                val chosen = pickedTime ?: return@Button
                                // Always recheck at confirmation time in case the clock advanced past the chosen minute.
                                val validEpoch = resolveExplicitDateTimeMillis(
                                    date = selectedDate,
                                    time = chosen,
                                    nowMillis = now
                                )
                                if (validEpoch == null) {
                                    pastTimeError = true
                                    return@Button
                                }
                                validEpoch
                            }
                            ARRIVAL -> now + TimeUnit.MINUTES.toMillis(LocationSnoozes.ARRIVAL_FALLBACK_MINUTES.toLong())
                            else -> now + TimeUnit.MINUTES.toMillis(selected.toLong())
                        }
                        val arrival = place.takeIf { selected == ARRIVAL }
                        if (selected == ARRIVAL && (arrival == null || !LocationSnoozes.canMonitorArrival(this@SnoozeChooserActivity))) {
                            refresh++
                            return@Button
                        }
                        onBusyChange(true)
                        failed = false
                        scope.launch {
                            val result = withContext(NonCancellable) { schedule(ids, deadline, arrival) }
                            if (result == null) {
                                onBusyChange(false)
                                failed = true
                            } else {
                                val message = if (result) getString(R.string.snooze_scheduled)
                                else getString(R.string.snooze_arrival_fallback_only, LocationSnoozes.ARRIVAL_FALLBACK_MINUTES)
                                Toast.makeText(this@SnoozeChooserActivity, message, Toast.LENGTH_SHORT).show()
                                finish()
                            }
                        }
                    }
                ) {
                    Text(stringResource(R.string.snooze_choose_title))
                }
            }
        }
    }

    private fun pickTimeOnly(previous: LocalTime?, defaultMinutes: Int, dark: Boolean, onSelected: (Int, Int) -> Unit) {
        val initial = previous ?: LocalTime.now().plusMinutes(defaultMinutes.toLong())
        val theme = if (dark) android.R.style.Theme_Material_Dialog_Alert else android.R.style.Theme_Material_Light_Dialog_Alert
        TimePickerDialog(
            this,
            theme,
            { _, hour, minute -> onSelected(hour, minute) },
            initial.hour,
            initial.minute,
            DateFormat.is24HourFormat(this)
        ).show()
    }

    private fun pickDateOnly(current: LocalDate, dark: Boolean, onSelected: (LocalDate) -> Unit) {
        val theme = if (dark) android.R.style.Theme_Material_Dialog_Alert else android.R.style.Theme_Material_Light_Dialog_Alert
        val picker = DatePickerDialog(
            this,
            theme,
            { _, year, month, day -> onSelected(LocalDate.of(year, month + 1, day)) },
            current.year,
            current.monthValue - 1,
            current.dayOfMonth
        )
        picker.datePicker.minDate = LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        picker.show()
    }

    private fun formatTimeOnly(date: LocalDate, time: LocalTime): String {
        val instant = date.atTime(time.hour, time.minute).atZone(ZoneId.systemDefault()).toInstant()
        return DateFormat.getTimeFormat(this).format(Date.from(instant))
    }

    private fun formatDateLabel(date: LocalDate): String {
        if (date == LocalDate.now()) return getString(R.string.snooze_date_today)
        val instant = date.atStartOfDay(ZoneId.systemDefault()).toInstant()
        return DateFormat.getDateFormat(this).format(Date.from(instant))
    }

    private fun openAppSettings() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }

    /** Returns null when no alarm was safely scheduled, or false for an arrival timer without a fence. */
    private suspend fun schedule(ids: List<String>, deadline: Long, place: SavedPlace?): Boolean? {
        val context = applicationContext
        val snooze = try {
            withContext(Dispatchers.IO) {
                val db = DosezyDatabase.getInstance(context)
                db.withTransaction {
                    val entries = ids.mapNotNull { db.scheduleDao().getScheduleEntryById(it) }
                    val user = entries.firstOrNull()?.userId
                    val actionable = entries.filter { entry ->
                        entry.userId == user && (entry.status == MedicationStatus.PENDING || entry.status == MedicationStatus.MISSED) &&
                            db.medicineDao().getMedicineByIdDirect(entry.medicineId)?.isArchived == false
                    }.map { it.entryId }
                    LocationSnoozes.scheduleAlert(context, actionable, deadline, place)?.also {
                        val manager = context.getSystemService(NotificationManager::class.java)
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
            val scheduler = AlarmScheduler(context)
            snooze.entryIds.forEach { id ->
                runCatching { scheduler.cancelSnooze(id, cancelLocation = false) }
                runCatching { scheduler.cancelNagging(id) }
                runCatching { scheduler.cancelIntakeSafeguardAlarm(id) }
            }
            runCatching { IntakeSafeguardManager.reconcileCountdown(context, snooze.entryIds) }
            val monitoring = place == null || LocationSnoozes.monitorArrival(context, snooze.id)
            runCatching { DosezyAppWidgetProvider.updateAppWidgetsImmediate(context) }
            monitoring
        }
    }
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
