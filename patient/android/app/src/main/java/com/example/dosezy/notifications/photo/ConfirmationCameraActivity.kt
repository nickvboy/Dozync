package com.example.dosezy.notifications.photo

import android.Manifest
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.Camera
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.Surface as AndroidSurface
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.lifecycleScope
import com.example.dosezy.R
import com.example.dosezy.notifications.AlarmActivity
import com.example.dosezy.ui.theme.DosezyTheme
import com.example.dosezy.ui.theme.dosezyStrongBorder
import com.example.dosezy.utils.LocaleHelper
import java.lang.ref.WeakReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs

/** Uses the device camera directly. No external camera app or shared media storage is involved. */
@Suppress("DEPRECATION")
open class ConfirmationCameraActivity : ComponentActivity(), SurfaceHolder.Callback {
    companion object {
        private const val ALARM_DARK_THEME = "alarm_dark_theme"

        fun intent(context: Context, alarmDarkTheme: Boolean?): Intent =
            if (alarmDarkTheme != null) {
                Intent(context, AlarmConfirmationCameraActivity::class.java).putExtra(ALARM_DARK_THEME, alarmDarkTheme)
            } else {
                Intent(context, ConfirmationCameraActivity::class.java)
            }
    }

    private val alarmModal get() = this is AlarmConfirmationCameraActivity
    private var camera: Camera? = null
    private var previewHolder: SurfaceHolder? = null
    private var resumed = false
    private var awaitingExternalPrompt = false
    private var completedSuccessfully = false
    private var cameraReady by mutableStateOf(false)
    private var failed by mutableStateOf(false)
    private var capturing by mutableStateOf(false)
    private var previewRatio by mutableStateOf(3f / 4f)

    override fun attachBaseContext(newBase: android.content.Context) {
        super.attachBaseContext(LocaleHelper.updateContextLocale(newBase, LocaleHelper.getSavedLanguage(newBase)))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (this is AlarmConfirmationCameraActivity) {
            AlarmConfirmationCameraActivity.activeInstance = WeakReference(this)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        if (getSystemService(KeyguardManager::class.java).isKeyguardLocked) {
            finish()
            return
        }
        enableEdgeToEdge()
        setContent {
            val savedDark = when (getSharedPreferences("app_prefs", MODE_PRIVATE).getString("theme", "system")) {
                "dark" -> true
                "light" -> false
                else -> isSystemInDarkTheme()
            }
            var granted by rememberSaveable { mutableStateOf(hasPermission()) }
            var requested by rememberSaveable { mutableStateOf(false) }
            val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
                awaitingExternalPrompt = false
                granted = it
            }
            val settings = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
                awaitingExternalPrompt = false
                granted = hasPermission()
            }
            LaunchedEffect(Unit) {
                granted = hasPermission()
                if (!granted && !requested) {
                    requested = true
                    awaitingExternalPrompt = true
                    permission.launch(Manifest.permission.CAMERA)
                }
            }
            DosezyTheme(darkTheme = intent.getBooleanExtra(ALARM_DARK_THEME, savedDark)) {
                val content: @Composable () -> Unit = {
                    CameraContent(granted) {
                        if (shouldShowRequestPermissionRationale(Manifest.permission.CAMERA)) {
                            awaitingExternalPrompt = true
                            permission.launch(Manifest.permission.CAMERA)
                        } else {
                            awaitingExternalPrompt = true
                            settings.launch(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                        }
                    }
                }
                if (alarmModal) {
                    Box(
                        modifier = Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 20.dp, vertical = 24.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Surface(
                            modifier = Modifier.widthIn(max = 400.dp).fillMaxWidth(),
                            shape = RoundedCornerShape(24.dp),
                            color = MaterialTheme.colorScheme.surface,
                            contentColor = MaterialTheme.colorScheme.onSurface,
                            tonalElevation = 6.dp,
                            shadowElevation = 8.dp,
                            border = dosezyStrongBorder(),
                            content = content
                        )
                    }
                } else {
                    Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                        Box(modifier = Modifier.fillMaxSize().safeDrawingPadding()) { content() }
                    }
                }
            }
        }
    }

    @Composable
    private fun CameraContent(granted: Boolean, onPermission: () -> Unit) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(if (alarmModal) 20.dp else 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                stringResource(R.string.take_photo_title),
                style = if (alarmModal) MaterialTheme.typography.titleLarge else MaterialTheme.typography.headlineSmall,
                modifier = Modifier.semantics { heading() }
            )
            Text(
                stringResource(R.string.take_photo_description),
                style = if (alarmModal) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.bodyLarge
            )
            when {
                !granted -> {
                    Text(stringResource(R.string.take_photo_permission))
                    Button(onClick = onPermission, modifier = Modifier.fillMaxWidth()) {
                        Text(stringResource(R.string.take_photo_allow_camera))
                    }
                }
                failed -> Text(stringResource(R.string.take_photo_failed))
                else -> {
                    AndroidView(
                        factory = { context ->
                            SurfaceView(context).apply {
                                // Protect the separately composed preview as well as the window.
                                setSecure(true)
                                holder.addCallback(this@ConfirmationCameraActivity)
                            }
                        },
                        modifier = if (alarmModal) {
                            Modifier.align(Alignment.CenterHorizontally).heightIn(max = 192.dp)
                                .aspectRatio(previewRatio, matchHeightConstraintsFirst = true)
                        } else {
                            Modifier.fillMaxWidth().aspectRatio(previewRatio)
                        }
                    )
                    DisposableEffect(Unit) { onDispose { closeCamera() } }
                }
            }
            if (alarmModal && granted && !failed) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    OutlinedButton(onClick = { finish() }) { Text(stringResource(android.R.string.cancel)) }
                    Button(
                        onClick = ::capture,
                        enabled = cameraReady && !capturing,
                        modifier = Modifier.padding(start = 8.dp)
                    ) { Text(stringResource(R.string.take_photo_capture)) }
                }
            } else {
                if (granted && !failed) {
                    Button(onClick = ::capture, enabled = cameraReady && !capturing, modifier = Modifier.fillMaxWidth()) {
                        Text(stringResource(R.string.take_photo_capture))
                    }
                }
                OutlinedButton(onClick = { finish() }, modifier = Modifier.fillMaxWidth()) {
                    Text(stringResource(android.R.string.cancel))
                }
            }
        }
    }

    private fun hasPermission() = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    override fun onResume() {
        super.onResume()
        resumed = true
        awaitingExternalPrompt = false
        openCamera()
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (alarmModal && !awaitingExternalPrompt && !completedSuccessfully && !isFinishing && !isChangingConfigurations) {
            abandonAlarmModal()
        }
    }

    override fun onPause() {
        resumed = false
        if (capturing) finish()
        closeCamera()
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        if (alarmModal && !awaitingExternalPrompt && !completedSuccessfully && !isFinishing && !isChangingConfigurations) {
            abandonAlarmModal()
        }
    }

    override fun onDestroy() {
        if (this is AlarmConfirmationCameraActivity && AlarmConfirmationCameraActivity.activeInstance?.get() == this) {
            AlarmConfirmationCameraActivity.activeInstance = null
        }
        if (alarmModal && !completedSuccessfully && !isChangingConfigurations) {
            AlarmActivity.onPhotoModalAbandoned()
        }
        super.onDestroy()
    }

    private fun abandonAlarmModal() {
        AlarmActivity.onPhotoModalAbandoned()
        if (!isFinishing) finish()
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        previewHolder = holder
        openCamera()
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) = Unit

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        previewHolder = null
        closeCamera()
    }

    private fun openCamera() {
        val holder = previewHolder ?: return
        if (!resumed || !hasPermission() || camera != null || capturing || failed) return
        try {
            val available = 0 until Camera.getNumberOfCameras()
            val info = Camera.CameraInfo()
            val id = available.firstOrNull {
                Camera.getCameraInfo(it, info)
                info.facing == Camera.CameraInfo.CAMERA_FACING_BACK
            } ?: available.first()
            Camera.getCameraInfo(id, info)
            val device = Camera.open(id)
            camera = device
            val degrees = when (windowManager.defaultDisplay.rotation) {
                AndroidSurface.ROTATION_90 -> 90
                AndroidSurface.ROTATION_180 -> 180
                AndroidSurface.ROTATION_270 -> 270
                else -> 0
            }
            val front = info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT
            val displayRotation = if (front) {
                (360 - (info.orientation + degrees) % 360) % 360
            } else {
                (info.orientation - degrees + 360) % 360
            }
            val parameters = device.parameters
            val pictureSize = parameters.supportedPictureSizes.filter { it.width.toLong() * it.height <= 2_000_000 }
                .maxByOrNull { it.width * it.height }
            if (pictureSize != null) {
                parameters.setPictureSize(pictureSize.width, pictureSize.height)
                val pictureRatio = pictureSize.width.toFloat() / pictureSize.height
                parameters.supportedPreviewSizes.minByOrNull {
                    abs(it.width.toFloat() / it.height - pictureRatio)
                }?.let { parameters.setPreviewSize(it.width, it.height) }
            }
            if (Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE in parameters.supportedFocusModes.orEmpty()) {
                parameters.focusMode = Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE
            }
            parameters.removeGpsData()
            parameters.setRotation(if (front) (info.orientation + degrees) % 360 else displayRotation)
            device.parameters = parameters
            val preview = parameters.previewSize
            previewRatio = if (displayRotation % 180 == 0) {
                preview.width.toFloat() / preview.height
            } else {
                preview.height.toFloat() / preview.width
            }
            device.setDisplayOrientation(displayRotation)
            device.setPreviewDisplay(holder)
            device.setErrorCallback { _, _ -> cameraFailed() }
            device.startPreview()
            cameraReady = true
        } catch (_: Exception) {
            cameraFailed()
        }
    }

    private fun capture() {
        val device = camera ?: return
        if (capturing || getSystemService(KeyguardManager::class.java).isKeyguardLocked) return
        capturing = true
        try {
            device.takePicture(null, null) { jpeg, _ ->
                closeCamera()
                lifecycleScope.launch {
                    // Finish the write even if the camera activity closes, then remove an orphaned result.
                    withContext(NonCancellable) {
                        val id = withContext(Dispatchers.IO) {
                            runCatching { PhotoConfirmation.stage(this@ConfirmationCameraActivity, jpeg) }.getOrNull()
                        }
                        if (isFinishing || isDestroyed || !resumed) {
                            id?.let { PhotoConfirmation.discard(this@ConfirmationCameraActivity, it) }
                        } else if (id == null) {
                            cameraFailed()
                        } else {
                            completedSuccessfully = true
                            setResult(RESULT_OK, Intent().putExtra(PhotoConfirmation.CAPTURE_ID, id))
                            finish()
                        }
                    }
                }
            }
        } catch (_: RuntimeException) {
            cameraFailed()
        }
    }

    private fun cameraFailed() {
        closeCamera()
        capturing = false
        failed = true
        if (alarmModal && !isFinishing) {
            Toast.makeText(this, R.string.take_photo_failed, Toast.LENGTH_LONG).show()
            finish()
        }
    }

    private fun closeCamera() {
        cameraReady = false
        camera?.release()
        camera = null
    }
}

/** A translucent camera window that leaves the full-screen reminder visible beneath it. */
class AlarmConfirmationCameraActivity : ConfirmationCameraActivity() {
    companion object {
        internal var activeInstance: WeakReference<AlarmConfirmationCameraActivity>? = null

        internal fun finishIfActive() {
            activeInstance?.get()?.let { activity ->
                if (!activity.isFinishing && !activity.isDestroyed) {
                    activity.runOnUiThread {
                        if (!activity.isFinishing && !activity.isDestroyed) {
                            activity.finish()
                        }
                    }
                }
            }
        }
    }
}
