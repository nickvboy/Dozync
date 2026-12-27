package com.example.dosezy.notifications.location

import android.net.Uri
import android.os.SystemClock
import java.io.IOException
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

internal data class AddressSuggestion(
    val name: String,
    val label: String,
    val latitude: Double,
    val longitude: Double
)

internal object PhotonAddressSearch {
    private const val RESULT_LIMIT = 5
    private val requestLock = Mutex()
    private var lastRequestAt = -1_000L

    suspend fun search(query: String): List<AddressSuggestion>? = requestLock.withLock {
        delay((lastRequestAt + 1_000L - SystemClock.elapsedRealtime()).coerceAtLeast(0))
        withContext(Dispatchers.IO) {
            lastRequestAt = SystemClock.elapsedRealtime()
            try {
                fetch(query)
            } catch (_: IOException) {
                null
            } catch (_: JSONException) {
                null
            }
        }
    }

    private fun fetch(query: String): List<AddressSuggestion>? {
        val url = Uri.parse("https://photon.komoot.io/api/").buildUpon()
            .appendQueryParameter("q", query)
            .appendQueryParameter("limit", RESULT_LIMIT.toString())
            .build()
        val connection = URL(url.toString()).openConnection() as HttpsURLConnection
        return try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 5_000
            connection.readTimeout = 5_000
            connection.setRequestProperty("Accept", "application/json")
            if (connection.responseCode != 200) return null
            connection.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
                val response = StringBuilder()
                val buffer = CharArray(2048)
                while (true) {
                    val count = reader.read(buffer)
                    if (count < 0) break
                    if (response.length + count > 128_000) return null
                    response.append(buffer, 0, count)
                }
                parse(response.toString())
            }
        } finally {
            connection.disconnect()
        }
    }

    internal fun parse(response: String): List<AddressSuggestion> {
        val features = JSONObject(response).getJSONArray("features")
        return (0 until minOf(features.length(), RESULT_LIMIT)).mapNotNull { index ->
            val feature = features.optJSONObject(index) ?: return@mapNotNull null
            val geometry = feature.optJSONObject("geometry") ?: return@mapNotNull null
            if (geometry.optString("type") != "Point") return@mapNotNull null
            val coords = geometry.optJSONArray("coordinates") ?: return@mapNotNull null
            val longitude = coords.optDouble(0)
            val latitude = coords.optDouble(1)
            if (longitude !in -180.0..180.0 || latitude !in -90.0..90.0) return@mapNotNull null
            val properties = feature.optJSONObject("properties") ?: return@mapNotNull null
            fun value(key: String) = properties.optString(key, "").trim()
            val streetAddress = listOf(value("housenumber"), value("street"))
                .filter(String::isNotBlank).joinToString(" ")
            val name = value("name").ifBlank { streetAddress }.ifBlank { value("city") }
            if (name.isBlank()) return@mapNotNull null
            val label = listOf(name, streetAddress, value("city"), value("state"), value("postcode"), value("country"))
                .filter(String::isNotBlank).distinct().joinToString(", ")
            AddressSuggestion(name, label, latitude, longitude)
        }.distinctBy(AddressSuggestion::label)
    }
}
