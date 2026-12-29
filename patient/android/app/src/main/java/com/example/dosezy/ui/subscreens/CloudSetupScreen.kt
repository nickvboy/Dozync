package com.example.dosezy.ui.subscreens

import android.os.Build
import com.example.dosezy.BuildConfig
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.text.input.KeyboardType
import com.example.dosezy.data.model.Gender
import com.example.dosezy.data.model.User
import com.example.dosezy.data.sync.DOZYNC_PORTAL_ORIGIN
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
fun CloudSetupScreen(
    navController: NavController,
    createInitially: Boolean = false,
    onOnboardingComplete: (() -> Unit)? = null
) {
    val currentUser by sharedUserViewModel().currentUser.collectAsState()
    val context = LocalContext.current
    val database = remember(context) { DosezyDatabase.getInstance(context) }
    val users by database.userDao().getAllUsers().collectAsState(initial = emptyList())
    val scope = rememberCoroutineScope()
    var status by remember { mutableStateOf(DozyncSyncManager.getStatusSnapshot(context)) }
    var serverUrl by remember { mutableStateOf(status.serverBaseUrl.ifBlank {
        DOZYNC_PORTAL_ORIGIN
    }) }
    var email by rememberSaveable { mutableStateOf(DozyncSyncPreferences.email(context).orEmpty()) }
    var createAccount by rememberSaveable { mutableStateOf(createInitially) }
    var displayName by rememberSaveable { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var freshProfile by remember { mutableStateOf(false) }
    var patientName by rememberSaveable { mutableStateOf("") }
    var patientAge by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var session by remember { mutableStateOf<PortalSession?>(null) }
    var localId by remember { mutableStateOf<String?>(null) }
    var remoteId by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var confirmSignOut by remember { mutableStateOf(false) }
    val links = DozyncSyncPreferences.links(context)
    val signedIn = status.enabled && status.state != SyncState.AUTH_REQUIRED

    suspend fun syncAndContinue(): String? {
        val cycle = DozyncSyncManager.reconcileNow(context, database) { affected ->
            val repository = ScheduleRepository(database)
            affected.forEach { repository.rescheduleAllAlarms(it, context) }
        }
        if (onOnboardingComplete != null &&
            database.userDao().getAllUsersDirect().any { it.userId in DozyncSyncPreferences.links(context) }) {
            onOnboardingComplete()
        }
        return cycle.errorSummary
    }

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

    LaunchedEffect(context) {
        while (true) {
            status = DozyncSyncManager.getStatusSnapshot(context)
            delay(1500)
        }
    }

    Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(modifier = Modifier.fillMaxSize()) {
            TopBar(navController, currentUser, stringResource(R.string.menu_cloud_setup),
                showBackButton = true, showNotificationStatus = false, actions = {})
            Column(
                modifier = Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Surface(shape = RoundedCornerShape(12.dp), border = dosezyStrongBorder(),
                    modifier = Modifier.fillMaxWidth(), shadowElevation = 4.dp) {
                    Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (session == null && !signedIn) {
                            Text("Use the same account on Android and the web. You can also continue on this device without an account.")
                        }
                        message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }

                        val pending = session
                        when {
                            Build.VERSION.SDK_INT < Build.VERSION_CODES.O -> Text("Portal sync requires Android 8 or later.")
                            pending != null -> {
                                Text("Choose a patient profile", style = MaterialTheme.typography.titleLarge)
                                Text(pending.email, style = MaterialTheme.typography.bodySmall)
                                pending.profiles.filter { it.id !in links.values }.forEach { profile ->
                                    FilterChip(!freshProfile && remoteId == profile.id, {
                                        freshProfile = false
                                        remoteId = profile.id
                                    }, label = { Text("${profile.name} (age ${profile.age})") }, enabled = !busy)
                                }
                                FilterChip(freshProfile, {
                                    freshProfile = true
                                    remoteId = null
                                }, label = { Text("Create a patient profile") }, enabled = !busy)
                                val unlinked = users.filter { it.userId !in links }
                                if (unlinked.isNotEmpty() && (freshProfile || remoteId != null)) {
                                    Text("Device profile", style = MaterialTheme.typography.titleSmall)
                                    FilterChip(localId == null, { localId = null },
                                        label = { Text("Keep device profiles separate") }, enabled = !busy)
                                    unlinked.forEach { user ->
                                        FilterChip(localId == user.userId, { localId = user.userId },
                                            label = { Text("Link ${user.fullName} (age ${user.age})") }, enabled = !busy)
                                    }
                                }
                                if (freshProfile && localId == null) {
                                    OutlinedTextField(patientName, { patientName = it }, label = { Text("Patient name") },
                                        enabled = !busy, singleLine = true, modifier = Modifier.fillMaxWidth())
                                    OutlinedTextField(patientAge, { patientAge = it }, label = { Text("Age") },
                                        enabled = !busy, singleLine = true,
                                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                        modifier = Modifier.fillMaxWidth())
                                }
                                if (localId != null && remoteId != null) {
                                    Text("The portal name, age, and gender are used first. Medicines and dose history from both profiles are combined.")
                                }
                                val age = patientAge.toIntOrNull()
                                val validFresh = freshProfile && (localId != null ||
                                    (patientName.trim().length in 1..120 && age != null && age in 0..130))
                                val resume = localId == null && remoteId == null && !freshProfile && links.isNotEmpty()
                                Text("Sync shares this profile, medicines, schedules, and dose history. Alarms, photos, location checks, and SMS stay on this device.")
                                Button(enabled = !busy && (remoteId != null || validFresh || resume),
                                    modifier = Modifier.fillMaxWidth(), onClick = { runAction {
                                        val newProfile = if (freshProfile && localId == null) {
                                            User(fullName = patientName.trim(), age = requireNotNull(age),
                                                gender = Gender.DO_NOT_SPECIFY, contactNumber = "")
                                        } else null
                                        DozyncSyncManager.enableSync(context, database, pending, localId, remoteId, newProfile)
                                        session = null
                                        syncAndContinue()
                                    } }) { Text(if (resume) "Resume sync" else "Agree and start sync") }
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
                                Button(enabled = !busy, onClick = { runAction { syncAndContinue() } }) { Text("Sync now") }
                                OutlinedButton(enabled = !busy, onClick = { confirmSignOut = true }) { Text("Sign out") }
                            }
                            else -> {
                                if (links.isNotEmpty()) {
                                    Text("Linked profiles and queued changes remain on this device. Sign in to the same account to resume. Use a separate Android user or installation for a different account.")
                                }
                                if (status.state == SyncState.AUTH_REQUIRED) Text("Sign in again to resume sync.")
                                val creating = createAccount && links.isEmpty()
                                Text(if (creating) "Create your Dozync account" else "Sign in to Dozync",
                                    style = MaterialTheme.typography.titleLarge)
                                if (BuildConfig.DEBUG) {
                                    OutlinedTextField(serverUrl, { serverUrl = it }, label = { Text("Test portal origin") },
                                        enabled = !busy && links.isEmpty(), singleLine = true, modifier = Modifier.fillMaxWidth())
                                }
                                if (creating) {
                                    OutlinedTextField(displayName, { displayName = it }, label = { Text("Your name") },
                                        enabled = !busy, singleLine = true, modifier = Modifier.fillMaxWidth())
                                }
                                OutlinedTextField(email, { email = it }, label = { Text("Email") },
                                    enabled = !busy && links.isEmpty(), singleLine = true,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                                    modifier = Modifier.fillMaxWidth())
                                OutlinedTextField(password, { password = it },
                                    label = { Text(if (creating) "Password (10+ characters)" else "Password") },
                                    enabled = !busy, singleLine = true, visualTransformation = PasswordVisualTransformation(),
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                                    modifier = Modifier.fillMaxWidth())
                                if (creating) {
                                    OutlinedTextField(confirmPassword, { confirmPassword = it }, label = { Text("Confirm password") },
                                        enabled = !busy, singleLine = true, visualTransformation = PasswordVisualTransformation(),
                                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                                        modifier = Modifier.fillMaxWidth())
                                }
                                if (creating && confirmPassword.isNotEmpty() && password != confirmPassword) {
                                    Text("Passwords do not match.", color = MaterialTheme.colorScheme.error)
                                }
                                val valid = email.isNotBlank() && password.isNotBlank() &&
                                    (!creating || (displayName.trim().length in 1..120 &&
                                        password.length in 10..128 && password == confirmPassword))
                                Button(enabled = !busy && valid, modifier = Modifier.fillMaxWidth(), onClick = { runAction {
                                    localId = null
                                    remoteId = null
                                    freshProfile = creating
                                    session = if (creating) {
                                        DozyncSyncManager.createAccount(context, serverUrl, displayName, email, password)
                                    } else DozyncSyncManager.signIn(context, serverUrl, email, password)
                                    password = ""
                                    confirmPassword = ""
                                    null
                                } }) { Text(if (creating) "Create account" else "Sign in") }
                                if (links.isEmpty()) {
                                    TextButton(enabled = !busy, onClick = {
                                        createAccount = !creating
                                        password = ""
                                        confirmPassword = ""
                                        message = null
                                    }) { Text(if (creating) "Already have an account? Sign in" else "Create an account") }
                                }
                                if (onOnboardingComplete != null) {
                                    TextButton(enabled = !busy, onClick = { navController.navigate("newuser/2") }) {
                                        Text(stringResource(R.string.portal_continue_local))
                                    }
                                }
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
