package com.example.dosezy.data.sync

import com.example.dosezy.BuildConfig
import java.net.URI

const val DOZYNC_PORTAL_ORIGIN = "https://meds.orbitsam.com"

data class PortalProfile(val id: String, val name: String, val age: Int)

class PortalSession internal constructor(
    val baseUrl: String,
    val accountId: String,
    val email: String,
    val profiles: List<PortalProfile>,
    internal val deviceId: String,
    internal val token: String
)

internal fun portalOrigin(input: String): String {
    val uri = runCatching { URI(input.trim().trimEnd('/')).parseServerAuthority() }.getOrNull()
    require(uri != null && uri.host != null && uri.rawPath.isEmpty() && uri.rawUserInfo == null &&
        uri.rawQuery == null && uri.rawFragment == null &&
        (uri.scheme == "https" || (BuildConfig.DEBUG && uri.scheme == "http" && uri.host == "10.0.2.2"))
    ) { "Enter the portal's HTTPS origin." }
    val port = if (uri.port == -1 || (uri.scheme == "https" && uri.port == 443)) "" else ":${uri.port}"
    val origin = "${uri.scheme}://${uri.host.lowercase()}$port"
    require(origin == DOZYNC_PORTAL_ORIGIN || (BuildConfig.DEBUG && origin == "http://10.0.2.2:3317")) {
        "Use the Dozync portal at $DOZYNC_PORTAL_ORIGIN."
    }
    return origin
}
