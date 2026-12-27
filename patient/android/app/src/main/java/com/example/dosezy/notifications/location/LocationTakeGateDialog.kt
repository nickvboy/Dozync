package com.example.dosezy.notifications.location

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.dosezy.R

@Composable
fun LocationTakeGateDialog(
    scheduledTimeText: String,
    onApproved: (LocationCheckResult.InRange?) -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    var attempt by remember { mutableIntStateOf(0) }
    var checking by remember { mutableStateOf(true) }
    var result by remember { mutableStateOf<LocationCheckResult?>(null) }

    LaunchedEffect(attempt) {
        if (!LocationSnoozes.isTakeVerificationRequired(context)) {
            onApproved(null)
            return@LaunchedEffect
        }
        checking = true
        result = null
        val check = LocationSnoozes.verifyCurrentLocation(context)
        if (check == null) {
            onApproved(null)
            return@LaunchedEffect
        }
        if (check is LocationCheckResult.InRange) {
            onApproved(check)
            return@LaunchedEffect
        }
        result = check
        checking = false
    }

    if (checking) {
        val placeName = remember(attempt) { LocationSnoozes.configuredPlace(context)?.name.orEmpty() }
        AlertDialog(
            onDismissRequest = onDismiss,
            containerColor = MaterialTheme.colorScheme.surface,
            titleContentColor = MaterialTheme.colorScheme.onSurface,
            textContentColor = MaterialTheme.colorScheme.onSurfaceVariant,
            title = {
                Text(
                    text = stringResource(R.string.location_take_checking_title),
                    modifier = Modifier.semantics { heading() }
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        CircularProgressIndicator(modifier = Modifier.size(24.dp), strokeWidth = 2.5.dp)
                        Text(
                            text = if (placeName.isNotBlank()) {
                                stringResource(R.string.location_take_checking_place, placeName)
                            } else {
                                stringResource(R.string.location_take_checking_body)
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }
                    if (scheduledTimeText.isNotBlank()) {
                        Text(
                            text = stringResource(R.string.location_take_scheduled_time, scheduledTimeText),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = onDismiss) {
                    Text(stringResource(R.string.cancel))
                }
            }
        )
        return
    }

    val blocked = result ?: return
    val isTooFar = blocked is LocationCheckResult.TooFar
    val titleRes = if (isTooFar) R.string.location_take_too_far_title else R.string.location_take_unavailable_title
    val detailText = when (blocked) {
        is LocationCheckResult.TooFar -> stringResource(
            R.string.location_take_too_far_body,
            blocked.distanceMeters,
            blocked.place.name,
            blocked.place.radiusMeters
        )
        is LocationCheckResult.Unavailable -> when (blocked.reason) {
            LocationUnavailableReason.PERMISSION_MISSING ->
                stringResource(R.string.location_take_unavailable_permission, blocked.place.name, blocked.place.radiusMeters)
            LocationUnavailableReason.SERVICES_OFF ->
                stringResource(R.string.location_take_unavailable_services, blocked.place.name, blocked.place.radiusMeters)
            LocationUnavailableReason.STALE_FIX ->
                stringResource(R.string.location_take_unavailable_stale, blocked.place.name, blocked.place.radiusMeters)
            LocationUnavailableReason.INACCURATE_FIX ->
                stringResource(R.string.location_take_unavailable_inaccurate, blocked.place.name, blocked.place.radiusMeters)
            LocationUnavailableReason.NO_FIX ->
                stringResource(R.string.location_take_unavailable_no_fix, blocked.place.name, blocked.place.radiusMeters)
        }
        is LocationCheckResult.InRange -> return
    }

    val settingsLabelRes = when (blocked) {
        is LocationCheckResult.Unavailable -> when (blocked.reason) {
            LocationUnavailableReason.PERMISSION_MISSING -> R.string.location_open_permission_settings
            LocationUnavailableReason.SERVICES_OFF -> R.string.location_open_services
            else -> R.string.location_open_settings_link
        }
        else -> R.string.location_open_settings_link
    }

    val openRecoverySettings: () -> Unit = {
        when (blocked) {
            is LocationCheckResult.Unavailable -> when (blocked.reason) {
                LocationUnavailableReason.PERMISSION_MISSING -> context.startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", context.packageName, null)
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
                LocationUnavailableReason.SERVICES_OFF -> context.startActivity(
                    Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
                else -> context.startActivity(
                    LocationSnoozeActivity.settings(context).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            }
            else -> context.startActivity(
                LocationSnoozeActivity.settings(context).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
        titleContentColor = MaterialTheme.colorScheme.onSurface,
        textContentColor = MaterialTheme.colorScheme.onSurfaceVariant,
        title = {
            Text(
                text = stringResource(titleRes),
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() }
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = detailText,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface
                )
                if (scheduledTimeText.isNotBlank()) {
                    Text(
                        text = stringResource(R.string.location_take_scheduled_time, scheduledTimeText),
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Text(
                    text = stringResource(R.string.location_take_reminder_remains_active),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 4.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Button(
                        onClick = { attempt++ },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(stringResource(R.string.location_take_retry))
                    }
                    OutlinedButton(
                        onClick = openRecoverySettings,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(stringResource(settingsLabelRes))
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(stringResource(R.string.cancel))
            }
        }
    )
}
