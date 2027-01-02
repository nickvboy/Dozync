package com.example.dosezy.ui.subscreens

import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.example.dosezy.R
import com.example.dosezy.data.model.User
import com.example.dosezy.data.sync.SyncState
import kotlinx.coroutines.CancellationException
import com.example.dosezy.data.DosezyDatabase
import com.example.dosezy.data.repository.ScheduleRepository
import com.example.dosezy.data.sync.DozyncAutoSyncScheduler
import com.example.dosezy.data.sync.DozyncSyncManager
import com.example.dosezy.data.sync.DozyncSyncOutboxStore
import com.example.dosezy.data.sync.DozyncSyncPreferences
import com.example.dosezy.data.sync.SyncConsentConfig
import com.example.dosezy.ui.components.TopBar
import com.example.dosezy.ui.theme.dosezyStrongBorder
import com.example.dosezy.utils.sharedUserViewModel
import kotlinx.coroutines.launch

@Composable
fun CloudSetupScreen(navController: NavController, onProfileOpened: () -> Unit = {}) {
    val userViewModel = sharedUserViewModel()
    val currentUser by userViewModel.currentUser.collectAsState()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var snapshot by remember { mutableStateOf(DozyncSyncManager.getStatusSnapshot(context)) }
    var serverUrl by remember { mutableStateOf(snapshot.serverBaseUrl.ifBlank { "https://meds.orbitsam.com" }) }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var confirmPhotoSync by remember { mutableStateOf(false) }
    var webProfiles by remember { mutableStateOf<List<User>>(emptyList()) }

    fun openProfile(profile: User) {
        userViewModel.setCurrentUser(profile)
        webProfiles = emptyList()
        statusMessage = "Opened ${profile.fullName}. Their medicines are available in Medicines."
        onProfileOpened()
    }

    fun runSyncTask(action: suspend () -> Unit) {
        busy = true
        statusMessage = null
        scope.launch {
            try {
                action()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                statusMessage = "Could not apply web changes. Try syncing again."
            } finally {
                snapshot = DozyncSyncManager.getStatusSnapshot(context)
                busy = false
            }
        }
    }

    suspend fun loadWebProfiles() {
        val db = DosezyDatabase.getInstance(context)
        val result = DozyncSyncManager.reconcileNow(context, db, refreshFromWeb = true) { affected ->
            val repo = ScheduleRepository(db)
            affected.forEach { repo.rescheduleAllAlarms(it, context) }
        }
        if (result.state != SyncState.SYNCED && result.state != SyncState.SYNCED_WITH_CONFLICTS) {
            statusMessage = result.errorSummary ?: "Could not reload web profiles."
            return
        }
        val profiles = result.webProfileIds.mapNotNull { db.userDao().getUserByIdDirect(it) }
        when (profiles.size) {
            0 -> statusMessage = "No patient profiles were found in this web account."
            1 -> openProfile(profiles.single())
            else -> webProfiles = profiles
        }
    }

    if (webProfiles.isNotEmpty()) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { webProfiles = emptyList() },
            title = { Text("Choose a web profile") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    webProfiles.forEach { profile ->
                        androidx.compose.material3.TextButton(onClick = { openProfile(profile) }) {
                            Text("${profile.fullName} (age ${profile.age})")
                        }
                    }
                }
            },
            confirmButton = {
                androidx.compose.material3.TextButton(onClick = { webProfiles = emptyList() }) { Text("Close") }
            }
        )
    }

    if (confirmPhotoSync) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { confirmPhotoSync = false },
            title = { Text("Sync dose photo thumbnails?") },
            text = { Text("Small copies of existing and future confirmation photos will be uploaded to this account's web dashboard. They are visible only when signed in, never on public share links. Turning this off stops new uploads; remove uploaded photos from the web dashboard.") },
            confirmButton = {
                androidx.compose.material3.TextButton(onClick = {
                    DozyncSyncPreferences.saveConsentConfig(context, snapshot.consent.copy(syncDosePhotoThumbnails = true))
                    confirmPhotoSync = false
                    snapshot = DozyncSyncManager.getStatusSnapshot(context)
                    DozyncAutoSyncScheduler.notifyLocalMutationEnqueued(context)
                }) { Text("Enable thumbnail sync") }
            },
            dismissButton = {
                androidx.compose.material3.TextButton(onClick = { confirmPhotoSync = false }) { Text("Cancel") }
            }
        )
    }

    fun refreshSnapshot() {
        snapshot = DozyncSyncManager.getStatusSnapshot(context)
    }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MaterialTheme.colorScheme.background
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            TopBar(
                navController = navController,
                currentUser = currentUser,
                title = stringResource(R.string.menu_cloud_setup),
                showBackButton = true,
                actions = {}
            )

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surface,
                    shadowElevation = 4.dp,
                    border = dosezyStrongBorder()
                ) {
                    Column(
                        modifier = Modifier.padding(18.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            text = "Opt-In Dozync Sync",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "Status: ${snapshot.state.name} · Auto-sync on reconnect: ${if (snapshot.enabled) "Active" else "Off"} · Cursor: rev #${snapshot.lastCursor} · Pending outbox: ${snapshot.pendingOutboxCount}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Text(
                            text = "Local Room storage, reminders, snoozes, photo confirmation, location checks, and carrier SMS always remain local-first. Confirmation photos, precise GPS places, and SMS contacts are never uploaded.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        statusMessage?.let { msg ->
                            Text(
                                text = msg,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                    }
                }

                if (!snapshot.enabled) {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surface,
                        shadowElevation = 4.dp,
                        border = dosezyStrongBorder()
                    ) {
                        Column(
                            modifier = Modifier.padding(18.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Text(
                                text = "Connect Dozync Server",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold
                            )
                            OutlinedTextField(
                                value = serverUrl,
                                onValueChange = { serverUrl = it },
                                label = { Text("Server URL") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = email,
                                onValueChange = { email = it },
                                label = { Text("Account Email") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = password,
                                onValueChange = { password = it },
                                label = { Text("Password") },
                                singleLine = true,
                                visualTransformation = PasswordVisualTransformation(),
                                modifier = Modifier.fillMaxWidth()
                            )
                            Button(
                                enabled = !busy && email.isNotBlank() && password.isNotBlank(),
                                modifier = Modifier.fillMaxWidth(),
                                onClick = {
                                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return@Button
                                    runSyncTask {
                                        val authRes = DozyncSyncManager.signInAndEnable(
                                            context, serverUrl, email, password, Build.MODEL ?: "Android Device"
                                        )
                                        if (authRes.isFailure) {
                                            statusMessage = authRes.exceptionOrNull()?.message ?: "Sign-in failed."
                                            return@runSyncTask
                                        }
                                        password = ""
                                        try {
                                            loadWebProfiles()
                                        } finally {
                                            DozyncAutoSyncScheduler.startMonitoring(context)
                                        }
                                    }
                                }
                            ) {
                                Text(if (busy) "Connecting..." else "Connect and load web profiles")
                            }
                        }
                    }
                } else {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surface,
                        shadowElevation = 4.dp,
                        border = dosezyStrongBorder()
                    ) {
                        Column(
                            modifier = Modifier.padding(18.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Text(
                                text = "Privacy Scopes (Local by Default)",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold
                            )
                            ConsentToggleRow(
                                label = "Sync allergies & medical conditions",
                                checked = snapshot.consent.syncClinicalProfileNotes,
                                onCheckedChange = { v ->
                                    DozyncSyncPreferences.saveConsentConfig(
                                        context,
                                        snapshot.consent.copy(syncClinicalProfileNotes = v)
                                    )
                                    refreshSnapshot()
                                }
                            )
                            ConsentToggleRow(
                                label = "Sync local verification badge (metadata only)",
                                checked = snapshot.consent.syncVerificationBadges,
                                onCheckedChange = { v ->
                                    DozyncSyncPreferences.saveConsentConfig(
                                        context,
                                        snapshot.consent.copy(syncVerificationBadges = v)
                                    )
                                    refreshSnapshot()
                                }
                            )
                            ConsentToggleRow(
                                label = "Sync profile contact phone number",
                                checked = snapshot.consent.syncContactDetails,
                                onCheckedChange = { v ->
                                    DozyncSyncPreferences.saveConsentConfig(
                                        context,
                                        snapshot.consent.copy(syncContactDetails = v)
                                    )
                                    refreshSnapshot()
                                }
                            )

                            ConsentToggleRow(
                                label = "Sync dose photo thumbnails to signed-in web dashboard",
                                checked = snapshot.consent.syncDosePhotoThumbnails,
                                onCheckedChange = { enabled ->
                                    if (enabled) confirmPhotoSync = true else {
                                        DozyncSyncPreferences.saveConsentConfig(
                                            context, snapshot.consent.copy(syncDosePhotoThumbnails = false)
                                        )
                                        refreshSnapshot()
                                    }
                                }
                            )

                            OutlinedButton(enabled = !busy, onClick = {
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) runSyncTask { loadWebProfiles() }
                            }) { Text("Reload and open web profile") }

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                Button(
                                    enabled = !busy,
                                    modifier = Modifier.weight(1f),
                                    onClick = {
                                        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return@Button
                                        runSyncTask {
                                            val db = DosezyDatabase.getInstance(context)
                                            val result = DozyncSyncManager.reconcileNow(context, db) { affected ->
                                                val repo = ScheduleRepository(db)
                                                affected.forEach { repo.rescheduleAllAlarms(it, context) }
                                            }
                                            statusMessage = result.errorSummary
                                                ?: "Synced: pushed ${result.pushedCount}, pulled ${result.pulledMedicines} medicines."
                                        }
                                    }
                                ) {
                                    Text(if (busy) "Syncing..." else "Sync Now")
                                }

                                OutlinedButton(
                                    enabled = !busy,
                                    modifier = Modifier.weight(1f),
                                    onClick = {
                                        DozyncAutoSyncScheduler.stopMonitoring(context)
                                        DozyncSyncPreferences.disconnect(context)
                                        DozyncSyncOutboxStore.getInstance(context).clearAll()
                                        statusMessage = "Disconnected. Auto-sync stopped; all local medications and history remain on device."
                                        refreshSnapshot()
                                    }
                                ) {
                                    Text("Disconnect")
                                }
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
                Spacer(modifier = Modifier.height(24.dp))
            }
        }
    }
}

@Composable
private fun ConsentToggleRow(
    label: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.weight(1f)
        )
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
