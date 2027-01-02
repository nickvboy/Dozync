package com.example.dosezy.data.sync

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.model.MedicationStatus
import org.json.JSONArray
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.UUID
import kotlin.math.max
import kotlin.math.roundToInt

/** Separate, opt-in upload. Never sends original photos, paths, or EXIF metadata. */
internal object DosePhotoSync {
    private const val MAX_UPLOADS_PER_CYCLE = 8
    private const val MAX_BYTES = 128 * 1024

    private fun thumbnail(file: File): ByteArray? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / sample > 512) sample *= 2
        var bitmap = BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: return null
        try {
            val orientation = runCatching {
                ExifInterface(file.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
            }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
            val matrix = Matrix().apply {
                when (orientation) {
                    ExifInterface.ORIENTATION_ROTATE_90 -> postRotate(90f)
                    ExifInterface.ORIENTATION_ROTATE_180 -> postRotate(180f)
                    ExifInterface.ORIENTATION_ROTATE_270 -> postRotate(270f)
                    ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> postScale(-1f, 1f)
                    ExifInterface.ORIENTATION_FLIP_VERTICAL -> postScale(1f, -1f)
                    ExifInterface.ORIENTATION_TRANSPOSE -> { postRotate(90f); postScale(-1f, 1f) }
                    ExifInterface.ORIENTATION_TRANSVERSE -> { postRotate(270f); postScale(-1f, 1f) }
                }
            }
            if (!matrix.isIdentity) {
                val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
                if (rotated !== bitmap) { bitmap.recycle(); bitmap = rotated }
            }
            val scale = minOf(1.0, 256.0 / max(bitmap.width, bitmap.height))
            if (scale < 1.0) {
                val scaled = Bitmap.createScaledBitmap(bitmap, max(1, (bitmap.width * scale).roundToInt()),
                    max(1, (bitmap.height * scale).roundToInt()), true)
                if (scaled !== bitmap) { bitmap.recycle(); bitmap = scaled }
            }
            val out = ByteArrayOutputStream()
            if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 75, out)) return null
            return out.toByteArray().takeIf { it.size <= MAX_BYTES }
        } finally { bitmap.recycle() }
    }

    private fun upload(baseUrl: String, token: String, entryId: String, bytes: ByteArray): Int {
        val encoded = URLEncoder.encode(entryId, "UTF-8").replace("+", "%20")
        val connection = URL("$baseUrl/api/v1/doses/$encoded/photo").openConnection() as HttpURLConnection
        return try {
            connection.requestMethod = "PUT"
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 10_000
            connection.readTimeout = 15_000
            connection.doOutput = true
            connection.setRequestProperty("Authorization", "Bearer $token")
            connection.setRequestProperty("Content-Type", "image/jpeg")
            connection.setFixedLengthStreamingMode(bytes.size)
            connection.outputStream.use { it.write(bytes) }
            connection.responseCode
        } finally { connection.disconnect() }
    }

    private fun marker(baseUrl: String, token: String, entryId: String, photoId: String): String =
        MessageDigest.getInstance("SHA-256").digest("$baseUrl|$token|$entryId|$photoId".toByteArray())
            .joinToString("") { "%02x".format(it) }

    /** Called on the sync IO dispatcher after schedule sync. True means retry later. */
    suspend fun sync(context: Context, database: DosezyDatabase): Boolean {
        if (!DozyncSyncPreferences.isEnabled(context) ||
            !DozyncSyncPreferences.getConsentConfig(context).syncDosePhotoThumbnails) return false
        val baseUrl = DozyncSyncPreferences.getServerBaseUrl(context).trimEnd('/')
        val token = DozyncSyncPreferences.getDeviceToken(context) ?: return false
        val uri = runCatching { URL(baseUrl) }.getOrNull() ?: return false
        // Never send bearer tokens or photos over an unencrypted network connection.
        if (uri.protocol != "https" || uri.userInfo != null) return false
        val directory = File(context.noBackupFilesDir, "take-confirmation-photos")
        val indexes = directory.listFiles()?.filter { it.extension == "json" }?.sortedBy { it.lastModified() }
            ?: return false
        val marks = context.getSharedPreferences("dose_photo_uploads", Context.MODE_PRIVATE)
        var attempts = 0
        var retry = false
        for (index in indexes) {
            if (!DozyncSyncPreferences.isEnabled(context) ||
                !DozyncSyncPreferences.getConsentConfig(context).syncDosePhotoThumbnails) return false
            val id = runCatching { UUID.fromString(index.nameWithoutExtension).toString() }.getOrNull() ?: continue
            val file = File(directory, "$id.jpg")
            if (!file.isFile || index.length() > 100_000L) continue
            val entries = runCatching { JSONArray(index.readText()) }.getOrNull() ?: continue
            var jpeg: ByteArray? = null
            for (i in 0 until minOf(entries.length(), 100)) {
                val entryId = entries.optString(i).takeIf { it.isNotBlank() && it.length <= 256 } ?: continue
                val key = marker(baseUrl, token, entryId, id)
                if (marks.getBoolean(key, false) || marks.getInt("fail_$key", 0) >= 3) continue
                val entry = database.scheduleDao().getScheduleEntryById(entryId) ?: continue
                if (entry.status != MedicationStatus.TAKEN_ON_TIME && entry.status != MedicationStatus.TAKEN_LATE) continue
                if (attempts >= MAX_UPLOADS_PER_CYCLE) return true
                if (!DozyncSyncPreferences.getConsentConfig(context).syncDosePhotoThumbnails) return false
                val bytes = jpeg ?: (runCatching { thumbnail(file) }.getOrNull() ?: break).also { jpeg = it }
                attempts++
                val status = runCatching { upload(baseUrl, token, entryId, bytes) }.getOrDefault(0)
                if (status in 200..299) marks.edit().putBoolean(key, true).apply()
                else if (status == 401 || status == 403) return false
                else if (status == 404) {
                    // A rejected or deleted dose must not block other thumbnails forever.
                    val failures = marks.getInt("fail_$key", 0) + 1
                    marks.edit().putInt("fail_$key", failures).apply()
                    if (failures < 3) retry = true
                } else retry = true
            }
        }
        return retry
    }
}
