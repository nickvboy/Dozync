package com.example.dosezy.notifications.location

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.example.dosezy.R
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.model.MedicationStatus
import com.example.dosezy.data.repository.ScheduleRepository
import com.example.dosezy.notifications.AlarmActivity
import com.example.dosezy.notifications.AlarmScheduler
import com.example.dosezy.notifications.IntakeSafeguardManager
import com.example.dosezy.notifications.MedicineAlarmReceiver
import com.example.dosezy.notifications.photo.PhotoConfirmation
import com.example.dosezy.notifications.photo.TakeConfirmationGate
import com.example.dosezy.ui.theme.DosezyTheme
import com.example.dosezy.ui.theme.dosezyStrongBorder
import com.example.dosezy.utils.LocaleHelper
import com.example.dosezy.utils.TimeCalculationUtils
import com.example.dosezy.utils.TimeFormatUtils
import com.example.dosezy.widget.DosezyAppWidgetProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.UUID

class LocationSnoozeActivity : ComponentActivity() {
    companion object {
        private const val SETTINGS_LINK = "settings_link"
        private const val VERIFY_TAKE = "verify_take"
        private const val PRIMARY_ENTRY_ID = "primary_entry_id"
        private const val ENTRY_IDS = "entries"
        private const val SCHEDULED_TIME = "scheduled_time"
        private const val IS_INTAKE_REALERT = "is_intake_realert"
        private const val CONFIRM_COUNTDOWN = "confirm_countdown"

        fun settings(context: Context) = Intent(context, LocationSnoozeActivity::class.java)

        fun settingsLink(context: Context) = settings(context).putExtra(SETTINGS_LINK, true)

        fun verifyTake(
            context: Context,
            entryId: String,
            entryIds: List<String>,
            scheduledTime: String,
            isIntakeReAlert: Boolean = false
        ): Intent = settings(context)
            .putExtra(VERIFY_TAKE, true)
            .putExtra(PRIMARY_ENTRY_ID, entryId)
            .putStringArrayListExtra(ENTRY_IDS, ArrayList(entryIds.filter { it.isNotBlank() }.distinct()))
            .putExtra(SCHEDULED_TIME, scheduledTime)
            .putExtra(IS_INTAKE_REALERT, isIntakeReAlert)

        fun confirmCountdown(context: Context, entryId: String, entryIds: List<String>) =
            verifyTake(context, entryId, entryIds, "").apply {
                putExtra(CONFIRM_COUNTDOWN, true)
                data = Uri.Builder().scheme("dozync").authority("confirm-countdown").appendPath(entryId).build()
            }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val showSettingsLink = intent.getBooleanExtra(SETTINGS_LINK, false)
        val verifyTake = intent.getBooleanExtra(VERIFY_TAKE, false)
        val primaryEntryId = intent.getStringExtra(PRIMARY_ENTRY_ID).orEmpty()
        val entryIds = intent.getStringArrayListExtra(ENTRY_IDS)?.filter { it.isNotBlank() }?.distinct().orEmpty()
        val scheduledTime = intent.getStringExtra(SCHEDULED_TIME).orEmpty()
        val isIntakeReAlert = intent.getBooleanExtra(IS_INTAKE_REALERT, false)
        val confirmCountdown = intent.getBooleanExtra(CONFIRM_COUNTDOWN, false)

        setContent {
            val prefs = remember { getSharedPreferences("app_prefs", Context.MODE_PRIVATE) }
            var savedTheme by remember { mutableStateOf(prefs.getString("theme", "system")) }
            DisposableEffect(lifecycle) {
                val observer = LifecycleEventObserver { _, event ->
                    if (event == Lifecycle.Event.ON_RESUME) {
                        savedTheme = prefs.getString("theme", "system")
                    }
                }
                lifecycle.addObserver(observer)
                onDispose { lifecycle.removeObserver(observer) }
            }
            val isDark = when (savedTheme) {
                "dark" -> true
                "light" -> false
                else -> isSystemInDarkTheme()
            }
            DosezyTheme(darkTheme = isDark) {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background,
                    contentColor = MaterialTheme.colorScheme.onBackground
                ) {
                    when {
                        verifyTake -> VerifyTakeScreen(
                            primaryEntryId = primaryEntryId,
                            entryIds = entryIds.ifEmpty { listOfNotNull(primaryEntryId.takeIf { it.isNotBlank() }) },
                            scheduledTime = scheduledTime,
                            isIntakeReAlert = isIntakeReAlert,
                            confirmCountdown = confirmCountdown
                        )
                        showSettingsLink -> LocationSettingsLink()
                        else -> LocationSettings()
                    }
                }
            }
        }
    }

    @Composable
    private fun VerifyTakeScreen(
        primaryEntryId: String,
        entryIds: List<String>,
        scheduledTime: String,
        isIntakeReAlert: Boolean,
        confirmCountdown: Boolean
    ) {
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        var submitting by remember { mutableStateOf(false) }
        val photoEnabled = PhotoConfirmation.isEnabled(context)
        val deferPhoto by produceState<Boolean?>(null, primaryEntryId) {
            value = photoEnabled && !confirmCountdown && !isIntakeReAlert && withContext(Dispatchers.IO) {
                val database = DosezyDatabase.getInstance(context)
                val entry = database.scheduleDao().getScheduleEntryById(primaryEntryId)
                entry != null && database.userDao().getUserByIdDirect(entry.userId)?.intakeSafeguardEnabled == true
            }
        }

        if (!submitting && deferPhoto != null) {
            TakeConfirmationGate(
                scheduledTimeText = scheduledTime,
                checkLocation = !confirmCountdown,
                entryIds = entryIds,
                capturePhoto = deferPhoto != true,
                onApproved = { inRange ->
                    if (submitting) return@TakeConfirmationGate
                    submitting = true
                    scope.launch {
                        if (confirmCountdown) {
                            IntakeSafeguardManager.confirmIntake(
                                context.applicationContext,
                                DosezyDatabase.getInstance(context),
                                expectedEntryId = primaryEntryId,
                                photoConfirmed = true
                            )
                        } else {
                            recordTakenFromNotification(
                                context = context.applicationContext,
                                primaryEntryId = primaryEntryId,
                                targetIds = entryIds,
                                scheduledTime = scheduledTime,
                                isIntakeReAlert = isIntakeReAlert
                            )
                        }
                        inRange?.let {
                            Toast.makeText(
                                context,
                                LocationSnoozes.formatInRangeMessage(context, it, scheduledTime),
                                Toast.LENGTH_LONG
                            ).show()
                        }
                        finish()
                    }
                },
                onDismiss = { finish() }
            )
        }
    }

    @Composable
    private fun LocationSettingsLink() {
        val context = LocalContext.current
        Column(
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                IconButton(onClick = { finish() }) {
                    Icon(
                        imageVector = Icons.Default.ArrowBack,
                        contentDescription = stringResource(R.string.btn_back),
                        tint = MaterialTheme.colorScheme.onBackground
                    )
                }
                Text(
                    text = stringResource(R.string.location_settings_title),
                    style = MaterialTheme.typography.headlineSmall,
                    color = MaterialTheme.colorScheme.onBackground,
                    modifier = Modifier.semantics { heading() }
                )
            }

            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                contentColor = MaterialTheme.colorScheme.onSurface,
                tonalElevation = 0.dp,
                shadowElevation = 2.dp,
                border = dosezyStrongBorder()
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = stringResource(R.string.location_permission_setup_notice),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = stringResource(R.string.location_opt_in_explanation),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            Spacer(modifier = Modifier.weight(1f))

            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Button(
                    onClick = { openAppSettings() },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(stringResource(R.string.location_open_permission_settings))
                }
                Button(
                    onClick = { context.startActivity(settings(context)) },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(stringResource(R.string.location_open_settings_link))
                }
            }
        }
    }

    @Composable
    private fun LocationSettings() {
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        var enabled by remember { mutableStateOf(LocationSnoozes.enabled(context)) }
        var place by remember { mutableStateOf(LocationSnoozes.configuredPlace(context)) }
        var addressSearch by remember { mutableStateOf(false) }
        var selectedAddress by remember { mutableStateOf<String?>(null) }
        var editor by remember { mutableStateOf<SavedPlace?>(null) }
        var confirmRemoval by remember { mutableStateOf<SavedPlace?>(null) }
        var captureJob by remember { mutableStateOf<Job?>(null) }
        var capturing by remember { mutableStateOf(false) }
        var captureFailed by remember { mutableStateOf(false) }
        var precise by remember { mutableStateOf(LocationSnoozes.hasPreciseLocation(context)) }
        var services by remember { mutableStateOf(LocationSnoozes.locationAvailable(context)) }

        fun refreshPermissions() {
            precise = LocationSnoozes.hasPreciseLocation(context)
            services = LocationSnoozes.locationAvailable(context)
        }

        DisposableEffect(lifecycle) {
            val observer = LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_RESUME) {
                    refreshPermissions()
                    enabled = LocationSnoozes.enabled(context)
                    place = LocationSnoozes.configuredPlace(context)
                }
                if (event == Lifecycle.Event.ON_STOP) {
                    captureJob?.cancel()
                    capturing = false
                }
            }
            lifecycle.addObserver(observer)
            onDispose { lifecycle.removeObserver(observer) }
        }

        val foregroundRequest = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
            refreshPermissions()
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                IconButton(onClick = { finish() }) {
                    Icon(
                        imageVector = Icons.Default.ArrowBack,
                        contentDescription = stringResource(R.string.btn_back),
                        tint = MaterialTheme.colorScheme.onBackground
                    )
                }
                Text(
                    text = stringResource(R.string.location_settings_title),
                    style = MaterialTheme.typography.headlineSmall,
                    color = MaterialTheme.colorScheme.onBackground,
                    modifier = Modifier.semantics { heading() }
                )
            }

            // Opt-in container
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                contentColor = MaterialTheme.colorScheme.onSurface,
                tonalElevation = 0.dp,
                shadowElevation = 2.dp,
                border = dosezyStrongBorder()
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Text(
                            text = stringResource(R.string.location_opt_in),
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1f)
                        )
                        Switch(
                            checked = enabled,
                            onCheckedChange = {
                                enabled = it
                                LocationSnoozes.setEnabled(context, it)
                            }
                        )
                    }
                    Text(
                        text = stringResource(R.string.location_opt_in_explanation),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            // Permissions container
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                contentColor = MaterialTheme.colorScheme.onSurface,
                tonalElevation = 0.dp,
                shadowElevation = 2.dp,
                border = dosezyStrongBorder()
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = stringResource(R.string.location_permissions_section_title),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.semantics { heading() }
                    )
                    Text(
                        text = stringResource(
                            if (precise) R.string.location_permission_granted_summary
                            else R.string.location_foreground_explanation
                        ),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (!precise) {
                        Button(
                            onClick = {
                                foregroundRequest.launch(
                                    arrayOf(
                                        Manifest.permission.ACCESS_FINE_LOCATION,
                                        Manifest.permission.ACCESS_COARSE_LOCATION
                                    )
                                )
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(stringResource(R.string.location_allow_precise))
                        }
                    }
                    OutlinedButton(
                        onClick = { openAppSettings() },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(stringResource(R.string.location_open_permission_settings))
                    }
                    if (!services) {
                        Text(
                            text = stringResource(R.string.location_services_off),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.error
                        )
                        OutlinedButton(
                            onClick = { startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)) },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(stringResource(R.string.location_open_services))
                        }
                    }
                }
            }

            // Configured place container
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                contentColor = MaterialTheme.colorScheme.onSurface,
                tonalElevation = 0.dp,
                shadowElevation = 2.dp,
                border = dosezyStrongBorder()
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = stringResource(R.string.location_saved_places),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.semantics { heading() }
                    )
                    val currentPlace = place
                    if (currentPlace == null) {
                        Text(
                            text = stringResource(R.string.location_no_places),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    } else {
                        Text(
                            text = currentPlace.name,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Medium,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = stringResource(R.string.location_radius_value, currentPlace.radiusMeters),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            TextButton(onClick = { editor = currentPlace }) {
                                Text(stringResource(R.string.location_edit))
                            }
                            TextButton(onClick = { confirmRemoval = currentPlace }) {
                                Text(stringResource(R.string.location_remove))
                            }
                        }
                    }
                    Button(
                        onClick = {
                            capturing = true
                            captureFailed = false
                            captureJob = scope.launch {
                                val fix = LocationSnoozes.captureFreshLocation(context, timeoutMs = 15_000L)
                                capturing = false
                                if (fix == null) {
                                    captureFailed = true
                                } else {
                                    val existing = place
                                    editor = SavedPlace(
                                        id = existing?.id ?: UUID.randomUUID().toString(),
                                        name = existing?.name ?: "",
                                        latitude = fix.latitude,
                                        longitude = fix.longitude,
                                        radiusMeters = existing?.radiusMeters ?: LocationSnoozes.DEFAULT_RADIUS_METERS,
                                        revision = ""
                                    )
                                }
                            }
                        },
                        enabled = precise && services && !capturing,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(stringResource(if (capturing) R.string.location_capturing else R.string.location_capture))
                    }
                    OutlinedButton(
                        onClick = { addressSearch = true },
                        enabled = !capturing,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(stringResource(R.string.location_address_search))
                    }
                    if (captureFailed) {
                        Text(
                            text = stringResource(R.string.location_capture_failed),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.error
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))
        }

        if (addressSearch) {
            AddressSearchDialog(onDismiss = { addressSearch = false }) { suggestion ->
                addressSearch = false
                selectedAddress = suggestion.label
                editor = SavedPlace(
                    id = place?.id ?: UUID.randomUUID().toString(),
                    name = suggestion.name.take(80),
                    latitude = suggestion.latitude,
                    longitude = suggestion.longitude,
                    radiusMeters = place?.radiusMeters ?: LocationSnoozes.DEFAULT_RADIUS_METERS,
                    revision = ""
                )
            }
        }

        editor?.let { target ->
            EditPlace(target, selectedAddress, onDismiss = {
                editor = null
                selectedAddress = null
            }) { updated ->
                LocationSnoozes.saveConfiguredPlace(context, updated)
                place = LocationSnoozes.configuredPlace(context)
                editor = null
                selectedAddress = null
            }
        }

        confirmRemoval?.let { target ->
            AlertDialog(
                onDismissRequest = { confirmRemoval = null },
                containerColor = MaterialTheme.colorScheme.surface,
                titleContentColor = MaterialTheme.colorScheme.onSurface,
                textContentColor = MaterialTheme.colorScheme.onSurfaceVariant,
                title = { Text(stringResource(R.string.location_remove_title, target.name)) },
                text = { Text(stringResource(R.string.location_remove_explanation)) },
                confirmButton = {
                    TextButton(onClick = {
                        LocationSnoozes.removeConfiguredPlace(context)
                        place = null
                        confirmRemoval = null
                    }) { Text(stringResource(R.string.location_remove)) }
                },
                dismissButton = {
                    TextButton(onClick = { confirmRemoval = null }) { Text(stringResource(R.string.cancel)) }
                }
            )
        }
    }

    private fun openAppSettings() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }
}

@Composable
private fun EditPlace(
    place: SavedPlace,
    selectedAddress: String?,
    onDismiss: () -> Unit,
    onSave: (SavedPlace) -> Unit
) {
    var name by rememberSaveable(place.id) { mutableStateOf(place.name) }
    var radius by rememberSaveable(place.id) { mutableStateOf(place.radiusMeters.toString()) }
    val radiusMeters = radius.toIntOrNull()
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
        titleContentColor = MaterialTheme.colorScheme.onSurface,
        textContentColor = MaterialTheme.colorScheme.onSurfaceVariant,
        title = { Text(stringResource(R.string.location_edit_place)) },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                selectedAddress?.let {
                    Text(stringResource(R.string.location_address_confirm, it))
                }
                OutlinedTextField(
                    value = name, onValueChange = { name = it.take(80) }, singleLine = true,
                    label = { Text(stringResource(R.string.location_place_name)) }
                )
                OutlinedTextField(
                    value = radius, onValueChange = { radius = it.take(4) }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    label = { Text(stringResource(R.string.location_radius_field)) },
                    supportingText = {
                        Text(
                            stringResource(
                                R.string.location_radius_range,
                                LocationSnoozes.MIN_RADIUS_METERS,
                                LocationSnoozes.MAX_RADIUS_METERS
                            )
                        )
                    }
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = name.isNotBlank() && radiusMeters != null &&
                    radiusMeters in LocationSnoozes.MIN_RADIUS_METERS..LocationSnoozes.MAX_RADIUS_METERS,
                onClick = { radiusMeters?.let { onSave(place.copy(name = name.trim(), radiusMeters = it)) } }
            ) { Text(stringResource(R.string.save)) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } }
    )
}

private suspend fun recordTakenFromNotification(
    context: Context,
    primaryEntryId: String,
    targetIds: List<String>,
    scheduledTime: String,
    isIntakeReAlert: Boolean
) = withContext(Dispatchers.IO + NonCancellable) {
    val database = DosezyDatabase.getInstance(context)
    val scheduleRepository = ScheduleRepository(database)
    val resolvedEntries = targetIds.mapNotNull { database.scheduleDao().getScheduleEntryById(it) }
    val firstEntry = resolvedEntries.firstOrNull()
    val finalAllIds = if (resolvedEntries.isNotEmpty()) {
        resolvedEntries
            .filter { entry ->
                (entry.status == MedicationStatus.PENDING || entry.status == MedicationStatus.MISSED) &&
                    database.medicineDao().getMedicineByIdDirect(entry.medicineId)?.isArchived == false
            }
            .map { it.entryId }
    } else {
        targetIds.distinct()
    }

    val notificationManager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (primaryEntryId.isNotBlank()) notificationManager.cancel(primaryEntryId.hashCode())
    targetIds.forEach { notificationManager.cancel(it.hashCode()) }

    if (resolvedEntries.isNotEmpty() && finalAllIds.isEmpty()) {
        AlarmActivity.stopActiveAlarmIfMatches(targetIds)
        return@withContext
    }

    val alarmScheduler = AlarmScheduler(context)
    finalAllIds.forEach { id ->
        alarmScheduler.cancelNagging(id)
        alarmScheduler.cancelSnooze(id)
    }

    val user = firstEntry?.let { database.userDao().getUserByIdDirect(it.userId) }
    if (user?.intakeSafeguardEnabled == true && !isIntakeReAlert) {
        val medicineNames = finalAllIds.mapNotNull { id ->
            val entry = database.scheduleDao().getScheduleEntryById(id)
            entry?.let { database.medicineDao().getMedicineByIdDirect(it.medicineId) }?.medicationName
        }
        val compositeMedName = if (medicineNames.size > 1) {
            medicineNames.joinToString(", ")
        } else {
            medicineNames.firstOrNull() ?: "Medicine"
        }
        val is24 = TimeFormatUtils.is24Hour(user.timeFormat, context)
        val timePattern = if (is24) "HH:mm" else "h:mm a"
        val locale = LocaleHelper.getLocale(user.language, context)
        val scheduledTimeStr = scheduledTime.takeIf { it.isNotBlank() }
            ?: firstEntry.scheduledDateTime.format(DateTimeFormatter.ofPattern(timePattern, locale))
        IntakeSafeguardManager.startCountdown(
            context = context,
            entryId = primaryEntryId.ifBlank { finalAllIds.first() },
            entryIds = finalAllIds,
            medicineName = compositeMedName,
            medicineNames = medicineNames,
            scheduledTime = scheduledTimeStr,
            durationSeconds = user.intakeCountdownSeconds,
            userId = firstEntry.userId
        )
        return@withContext
    }

    val now = LocalDateTime.now()
    val takenAt = now.format(DateTimeFormatter.ISO_LOCAL_DATE_TIME)
    finalAllIds.forEach { id ->
        val entry = database.scheduleDao().getScheduleEntryById(id)
        val entryUser = entry?.let { database.userDao().getUserByIdDirect(it.userId) } ?: user
        val lateAfter = entryUser?.lateAfterMinutes ?: 180
        val status = if (entry != null && TimeCalculationUtils.isTakenLate(entry.scheduledDateTime, now, lateAfter)) {
            "TAKEN_LATE"
        } else {
            "TAKEN_ON_TIME"
        }
        alarmScheduler.cancelNagging(id)
        alarmScheduler.cancelSnooze(id)
        alarmScheduler.cancelIntakeSafeguardAlarm(id)
        scheduleRepository.recordDoseTaken(id, status, takenAt, context, notes = null, syncSlotNotification = false)
    }

    val entries = finalAllIds.mapNotNull { database.scheduleDao().getScheduleEntryById(it) }
    val distinctSlots = entries.distinctBy { Pair(it.userId, it.scheduledDateTime.withSecond(0).withNano(0)) }
    if (distinctSlots.isNotEmpty()) {
        distinctSlots.forEach { slotEntry ->
            scheduleRepository.syncSlotNotificationAndAlarms(slotEntry.entryId, slotEntry, context)
        }
    } else {
        val updatedFirstEntry = database.scheduleDao().getScheduleEntryById(primaryEntryId) ?: firstEntry
        if (updatedFirstEntry != null) {
            scheduleRepository.syncSlotNotificationAndAlarms(primaryEntryId, updatedFirstEntry, context)
        } else {
            runCatching { DosezyAppWidgetProvider.updateAppWidgetsImmediate(context) }
        }
    }
    AlarmActivity.stopActiveAlarmIfMatches(finalAllIds)
}
