package com.example.dosezy.ui.subscreens

import android.os.Build
import com.example.dosezy.BuildConfig
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.material3.ExperimentalMaterial3Api
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import com.example.dosezy.data.sync.PortalSession
import com.example.dosezy.data.sync.SyncState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.example.dosezy.R
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.repository.ScheduleRepository
import com.example.dosezy.data.sync.DozyncSyncManager
import com.example.dosezy.data.sync.DozyncSyncPreferences
import com.example.dosezy.ui.components.TopBar
import com.example.dosezy.ui.theme.dosezyStrongBorder
import com.example.dosezy.utils.sharedUserViewModel
import kotlinx.coroutines.launch


@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CloudSetupScreen(navController: NavController) {
    val currentUser by sharedUserViewModel().currentUser.collectAsState()
    val context = LocalContext.current
    val database = remember(context) { DosezyDatabase.getInstance(context) }
    val users by database.userDao().getAllUsers().collectAsState(initial = emptyList())
    val scope = rememberCoroutineScope()
    var status by remember { mutableStateOf(DozyncSyncManager.getStatusSnapshot(context)) }
    var serverUrl by remember { mutableStateOf(status.serverBaseUrl.ifBlank {
        if (BuildConfig.DEBUG) "http://10.0.2.2:3317" else ""
    }) }
    var email by remember { mutableStateOf(DozyncSyncPreferences.email(context).orEmpty()) }
    var password by remember { mutableStateOf("") }
    var session by remember { mutableStateOf<PortalSession?>(null) }
    var localId by remember { mutableStateOf<String?>(null) }
    var remoteId by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var confirmSignOut by remember { mutableStateOf(false) }
    val links = DozyncSyncPreferences.links(context)
    val signedIn = status.enabled && status.state != SyncState.AUTH_REQUIRED

    fun runAction(action: suspend () -> String?) {
        busy = true
        message = null
        scope.launch {
            try {
                message = action()
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (error: Exception) {
                message = when (error) {
                    is java.io.IOException -> "Could not reach the portal. Try again when connected."
                    is IllegalStateException, is IllegalArgumentException ->
                        error.message?.takeUnless { it == "Check failed." || it == "Failed requirement." }
                            ?: "The portal connection could not be completed."
                    else -> "The portal connection could not be completed."
                }
            } finally {
                status = DozyncSyncManager.getStatusSnapshot(context)
                busy = false
            }
        }
    }

    suspend fun sync(): String? {
        val cycle = DozyncSyncManager.reconcileNow(context, database) { affected ->
            val repository = ScheduleRepository(database)
            affected.forEach { repository.rescheduleAllAlarms(it, context) }
        }
        return cycle.errorSummary
    }

    LaunchedEffect(context) {
        while (true) {
            status = DozyncSyncManager.getStatusSnapshot(context)
            delay(1500)
        }
    }

    Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(modifier = Modifier.fillMaxSize()) {
            TopBar(navController, currentUser, stringResource(R.string.menu_cloud_setup),
                showBackButton = true, actions = {})
            Column(
                modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Surface(shape = RoundedCornerShape(12.dp), border = dosezyStrongBorder(),
                    modifier = Modifier.fillMaxWidth(), shadowElevation = 4.dp) {
                    Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("Sync is optional. You can use medicines, dose history, and reminders offline.")
                        message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }

                        val pending = session
                        when {
                            Build.VERSION.SDK_INT < Build.VERSION_CODES.O -> Text("Portal sync requires Android 8 or later.")
                            pending != null -> {
                                Text("Choose profiles for ${pending.email}", style = MaterialTheme.typography.titleSmall)
                                Text("Choose a device profile to share its medicines, schedule, and dose history. Choose a portal profile to download it or link it to the selected device profile. Review both names before linking. Photos, location, and contacts stay on this device.")
                                Text("Device profile")
                                FilterChip(localId == null, { localId = null }, label = { Text("No device profile") }, enabled = !busy)
                                users.filter { it.userId !in links }.forEach { user ->
                                    FilterChip(localId == user.userId, { localId = user.userId },
                                        label = { Text("${user.fullName} ? age ${user.age} ? ${user.userId.takeLast(6)}") }, enabled = !busy)
                                }
                                Text("Portal profile")
                                FilterChip(remoteId == null, { remoteId = null }, label = { Text("New portal profile") }, enabled = !busy)
                                pending.profiles.filter { it.id !in links.values }.forEach { profile ->
                                    FilterChip(remoteId == profile.id, { remoteId = profile.id },
                                        label = { Text("${profile.name} ? age ${profile.age} ? ${profile.id.takeLast(6)}") }, enabled = !busy)
                                }
                                if (localId != null && remoteId != null) {
                                    Text("First sync uses the portal profile name, age, and gender and combines the medicine lists. Review both lists for duplicate medicines.")
                                }
                                Button(enabled = !busy && (localId != null || remoteId != null || links.isNotEmpty()),
                                    modifier = Modifier.fillMaxWidth(),
                                    onClick = { runAction {
                                        DozyncSyncManager.enableSync(context, database, pending, localId, remoteId)
                                        session = null
                                        sync()
                                    } }) {
                                    Text(if (localId == null && remoteId == null && links.isNotEmpty()) "Resume linked profiles" else "Confirm and sync")
                                }
                                OutlinedButton(enabled = !busy, onClick = { runAction {
                                    session = null
                                    DozyncSyncManager.cancelSignIn(pending)
                                    null
                                } }) { Text("Cancel") }
                            }
                            signedIn -> {
                                Text(DozyncSyncPreferences.email(context).orEmpty())
                                Text(when (status.state) {
                                    SyncState.SYNCED -> "Up to date"
                                    SyncState.SYNCED_WITH_CONFLICTS -> "Synced. Review conflicts in the portal."
                                    SyncState.RETRY_SCHEDULED -> "Sync will retry"
                                    SyncState.SYNCING -> "Syncing"
                                    SyncState.ERROR -> "Sync needs attention"
                                    else -> "Ready to sync"
                                })
                                status.lastError?.takeIf { it != message }?.let { Text(it) }
                                if (status.pendingOutboxCount > 0) Text("${status.pendingOutboxCount} changes waiting to sync")
                                users.filter { it.userId in links }.forEach { Text("Linked profile ? ${it.fullName}") }
                                Button(enabled = !busy, onClick = { runAction { sync() } }) { Text("Sync now") }
                                OutlinedButton(enabled = !busy, onClick = { confirmSignOut = true }) { Text("Sign out") }
                            }
                            else -> {
                                if (links.isNotEmpty()) {
                                    Text("Linked profiles and queued changes remain on this device. Sign in to the same account to resume. Use a separate Android user or installation for a different account.")
                                }
                                if (status.state == SyncState.AUTH_REQUIRED) Text("Sign in again to resume sync.")
                                OutlinedTextField(serverUrl, { serverUrl = it }, label = { Text("Portal URL") },
                                    enabled = !busy && links.isEmpty(), singleLine = true, modifier = Modifier.fillMaxWidth())
                                OutlinedTextField(email, { email = it }, label = { Text("Portal email") },
                                    enabled = !busy && links.isEmpty(), singleLine = true, modifier = Modifier.fillMaxWidth())
                                OutlinedTextField(password, { password = it }, label = { Text("Password") },
                                    enabled = !busy, singleLine = true, visualTransformation = PasswordVisualTransformation(),
                                    modifier = Modifier.fillMaxWidth())
                                Button(enabled = !busy && email.isNotBlank() && password.isNotBlank(),
                                    modifier = Modifier.fillMaxWidth(), onClick = { runAction {
                                        val enteredPassword = password
                                        password = ""
                                        localId = null
                                        remoteId = null
                                        session = DozyncSyncManager.signIn(context, serverUrl, email, enteredPassword)
                                        null
                                    } }) { Text("Sign in") }
                            }
                        }
                        if (busy) Text("Working?")
                    }
                }
                Spacer(modifier = Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
            }
        }
    }

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            title = { Text("Sign out of Dozync?") },
            text = { Text("Sync will pause. Linked profiles, queued changes, and reminders stay on this device.") },
            confirmButton = { Button(onClick = {
                confirmSignOut = false
                runAction {
                    if (DozyncSyncManager.signOut(context)) "Signed out on this device."
                    else "Signed out on this device. You can revoke this device from the portal when online."
                }
            }) { Text("Sign out") } },
            dismissButton = { OutlinedButton(onClick = { confirmSignOut = false }) { Text("Cancel") } }
        )
    }
}
