package com.example.dosezy.notifications.photo

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.example.dosezy.R
import com.example.dosezy.notifications.location.LocationCheckResult
import com.example.dosezy.notifications.location.LocationSnoozes
import com.example.dosezy.notifications.location.LocationTakeGateDialog
import java.io.File
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray

object PhotoConfirmation {
    private const val ENABLED = "require_take_confirmation_photo"
    internal const val CAPTURE_ID = "capture_id"

    fun isEnabled(context: Context): Boolean =
        context.getSharedPreferences("app_prefs", Context.MODE_PRIVATE).getBoolean(ENABLED, false)

    fun setEnabled(context: Context, enabled: Boolean) {
        context.getSharedPreferences("app_prefs", Context.MODE_PRIVATE).edit()
            .putBoolean(ENABLED, enabled).apply()
    }

    fun hasCameraPermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED

    fun isTakeGateRequired(context: Context): Boolean =
        isEnabled(context) || LocationSnoozes.isTakeVerificationRequired(context)

    private fun directory(context: Context) = File(context.noBackupFilesDir, "take-confirmation-photos")

    private fun pending(context: Context, id: String): File? {
        val uuid = runCatching { UUID.fromString(id) }.getOrNull() ?: return null
        return File(directory(context), "pending-$uuid.jpg")
    }

    internal fun stage(context: Context, jpeg: ByteArray): String {
        // Android can supply a black frame when camera access is blocked by the system.
        val sample = checkNotNull(BitmapFactory.decodeByteArray(
            jpeg, 0, jpeg.size, BitmapFactory.Options().apply { inSampleSize = 16 }
        ))
        try {
            val pixels = IntArray(sample.width * sample.height)
            sample.getPixels(pixels, 0, sample.width, 0, 0, sample.width, sample.height)
            check(pixels.any { (it and 0x00ffffff) != 0 })
        } finally {
            sample.recycle()
        }
        val directory = directory(context)
        check(directory.isDirectory || directory.mkdirs())
        // A process death may leave a staged capture with no live confirmation.
        val expiry = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
        directory.listFiles()?.filter { it.name.startsWith("pending-") && it.lastModified() < expiry }
            ?.forEach { it.delete() }
        val id = UUID.randomUUID().toString()
        val file = checkNotNull(pending(context, id))
        try {
            file.writeBytes(jpeg)
        } catch (error: Exception) {
            file.delete()
            throw error
        }
        return id
    }

    internal fun keep(context: Context, id: String, entryIds: List<String>): Boolean {
        val file = pending(context, id) ?: return false
        if (file.length() == 0L) return false
        val image = File(file.parentFile, "$id.jpg")
        if (!file.renameTo(image)) return false
        if (entryIds.isEmpty()) return true
        val index = File(file.parentFile, "$id.json")
        return try {
            index.writeText(JSONArray(entryIds.distinct()).toString())
            true
        } catch (_: Exception) {
            index.delete()
            image.delete()
            false
        }
    }

    internal fun discard(context: Context, id: String) {
        pending(context, id)?.delete()
    }
}

/** Runs the existing location approval before continuing the explicit Take action. */
@Composable
fun TakeConfirmationGate(
    scheduledTimeText: String,
    onApproved: (LocationCheckResult.InRange?) -> Unit,
    onDismiss: () -> Unit,
    checkLocation: Boolean = true,
    entryIds: List<String> = emptyList(),
    capturePhoto: Boolean = true,
    alarmModalDarkTheme: Boolean? = null,
    onPhotoModalOpening: () -> Unit = {}
) {
    val context = LocalContext.current
    var launched by rememberSaveable { mutableStateOf(false) }
    var captureId by rememberSaveable { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var failed by rememberSaveable { mutableStateOf(false) }
    val photoRequired = capturePhoto && PhotoConfirmation.isEnabled(context)
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val id = result.data?.getStringExtra(PhotoConfirmation.CAPTURE_ID)
        if (result.resultCode == Activity.RESULT_OK && id != null) captureId = id else onDismiss()
    }
    fun cancel() {
        captureId?.let { PhotoConfirmation.discard(context, it) }
        onDismiss()
    }
    LaunchedEffect(photoRequired, launched) {
        if (photoRequired && !launched) {
            launched = true
            try {
                if (alarmModalDarkTheme != null) onPhotoModalOpening()
                launcher.launch(ConfirmationCameraActivity.intent(context, alarmModalDarkTheme))
            } catch (_: RuntimeException) {
                failed = true
            }
        }
    }
    var locationResult by remember { mutableStateOf<LocationCheckResult.InRange?>(null) }
    fun approve(inRange: LocationCheckResult.InRange?) {
        if (captureId == null) {
            onApproved(inRange)
        } else {
            locationResult = inRange
            saving = true
        }
    }
    val staged = captureId
    when {
        failed && alarmModalDarkTheme != null -> LaunchedEffect(Unit) {
            Toast.makeText(context, R.string.take_photo_failed, Toast.LENGTH_LONG).show()
            cancel()
        }
        failed -> AlertDialog(
            onDismissRequest = ::cancel,
            title = { Text(stringResource(R.string.take_photo_title)) },
            text = { Text(stringResource(R.string.take_photo_failed)) },
            confirmButton = {
                TextButton(onClick = ::cancel) { Text(stringResource(android.R.string.ok)) }
            }
        )
        saving && staged != null -> LaunchedEffect(staged) {
            if (withContext(Dispatchers.IO) { PhotoConfirmation.keep(context, staged, entryIds) }) {
                onApproved(locationResult)
            } else {
                failed = true
            }
        }
        photoRequired && staged == null -> Unit
        checkLocation -> LocationTakeGateDialog(scheduledTimeText, ::approve, ::cancel)
        else -> LaunchedEffect(Unit) { approve(null) }
    }
}

/** Use at final submit points that already run their own location flow. */
@Composable
fun rememberPhotoConfirmation(): (List<String>, () -> Unit) -> Unit {
    val context = LocalContext.current
    var pending by remember { mutableStateOf<Pair<List<String>, () -> Unit>?>(null) }
    pending?.let { (ids, submit) ->
        TakeConfirmationGate(
            scheduledTimeText = "",
            checkLocation = false,
            entryIds = ids,
            onApproved = {
                pending = null
                submit()
            },
            onDismiss = { pending = null }
        )
    }
    return { ids, submit ->
        if (!PhotoConfirmation.isEnabled(context)) submit()
        else if (pending == null) pending = ids to submit
    }
}
