package com.example.dosezy.ui.subscreens.preferences

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Sms
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.example.dosezy.R
import com.example.dosezy.data.model.User
import com.example.dosezy.data.model.normalizeArabicDigits
import com.example.dosezy.notifications.sms.SharedContact
import com.example.dosezy.notifications.sms.SmsContactStore
import com.example.dosezy.notifications.sms.SmsDeliveryStatus
import com.example.dosezy.notifications.sms.SmsNotificationManager
import com.example.dosezy.ui.components.AppSwitch
import com.example.dosezy.ui.components.PreferenceItem
import com.example.dosezy.ui.theme.dosezyFieldUnfocusedBorderColor
import com.example.dosezy.ui.theme.dosezyStrongBorder
import java.time.LocalDateTime

enum class SmsSubpage {
    OPTIONS,
    CONTACTS
}

fun LazyListScope.smsPreferencesSection(
    currentUser: User?,
    onOpenSmsOptions: () -> Unit,
    onOpenSmsContacts: () -> Unit,
    searchQuery: String = "",
    showHeader: Boolean = true
) {
    val query = searchQuery.trim()

    item {
        val context = LocalContext.current
        val optionsTitle = stringResource(R.string.pref_sms_options)
        val optionsDesc = stringResource(R.string.pref_sms_options_desc)
        val contactsTitle = stringResource(R.string.pref_sms_contacts)
        val contactsDesc = stringResource(R.string.pref_sms_contacts_desc)

        val matchesOptions = query.isEmpty() ||
            optionsTitle.contains(query, ignoreCase = true) ||
            optionsDesc.contains(query, ignoreCase = true)
        val matchesContacts = query.isEmpty() ||
            contactsTitle.contains(query, ignoreCase = true) ||
            contactsDesc.contains(query, ignoreCase = true)

        if (matchesOptions || matchesContacts) {
            val userId = currentUser?.userId
            val enabled = SmsNotificationManager.isEnabled(context, userId)
            val optedInCount = SmsContactStore.optedInRecipients(context, userId).size

            Column {
                if (showHeader) {
                    Text(
                        text = stringResource(R.string.pref_section_sms),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp)
                    )
                }
                if (matchesOptions) {
                    val stateValue = when {
                        SmsNotificationManager.isDraftEnabled(context, userId) -> stringResource(R.string.sms_draft_title)
                        enabled -> stringResource(R.string.sms_state_on)
                        else -> stringResource(R.string.sms_state_off)
                    }
                    PreferenceItem(
                        title = optionsTitle,
                        currentValue = "$stateValue • $optionsDesc",
                        iconName = "sms",
                        onClick = onOpenSmsOptions
                    )
                }
                if (matchesContacts) {
                    val countValue = if (optedInCount > 0) {
                        stringResource(R.string.sms_contacts_opted_in_count, optedInCount)
                    } else {
                        stringResource(R.string.sms_contacts_none_opted_in)
                    }
                    PreferenceItem(
                        title = contactsTitle,
                        currentValue = countValue,
                        iconName = "sms_contacts",
                        onClick = onOpenSmsContacts
                    )
                }
            }
        }
    }
}

@Composable
fun SmsOptionsSubpage(currentUser: User?) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val userId = currentUser?.userId

    var refreshTick by remember { mutableIntStateOf(0) }
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) refreshTick++
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    var enabled by remember(userId, refreshTick) {
        mutableStateOf(SmsNotificationManager.isEnabled(context, userId))
    }
    var draftEnabled by remember(userId, refreshTick) {
        mutableStateOf(SmsNotificationManager.isDraftEnabled(context, userId))
    }
    var customMessage by remember(userId) {
        mutableStateOf(SmsNotificationManager.getCustomMessage(context, userId))
    }
    val hasPermission = remember(refreshTick) { SmsNotificationManager.hasSmsPermission(context) }
    val isSupported = remember(refreshTick) { SmsNotificationManager.isSmsSupported(context) }
    val lastStatus = remember(userId, refreshTick) { SmsNotificationManager.getLastStatus(context, userId) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        refreshTick++
    }

    val previewText = remember(currentUser, customMessage, refreshTick) {
        SmsNotificationManager.formatApprovalMessage(
            context = context,
            user = currentUser,
            approvalTime = LocalDateTime.now(),
            customMessage = customMessage
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            shadowElevation = 2.dp,
            border = dosezyStrongBorder()
        ) {
            Row(
                modifier = Modifier.fillMaxWidth()
                    .toggleable(draftEnabled, enabled = userId != null, role = Role.Switch) { next ->
                        SmsNotificationManager.setDraftEnabled(context, userId, next)
                        draftEnabled = next
                        enabled = SmsNotificationManager.isEnabled(context, userId)
                    }
                    .padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(stringResource(R.string.sms_draft_title), style = MaterialTheme.typography.titleMedium)
                    Text(
                        stringResource(R.string.sms_draft_settings),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                AppSwitch(checked = draftEnabled, onCheckedChange = null)
            }
        }

        // Automatic SMS toggle
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            shadowElevation = 2.dp,
            border = dosezyStrongBorder()
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .toggleable(
                        value = enabled,
                        enabled = userId != null,
                        role = Role.Switch
                    ) { next ->
                        enabled = next
                        SmsNotificationManager.setEnabled(context, userId, next)
                        draftEnabled = SmsNotificationManager.isDraftEnabled(context, userId)
                    }
                    .padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .padding(end = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(16.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Sms,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(36.dp)
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(
                            text = stringResource(R.string.sms_options_enable_title),
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = stringResource(R.string.sms_options_enable_desc),
                            fontSize = 14.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
                AppSwitch(checked = enabled, onCheckedChange = null)
            }
        }

        // Consent & carrier disclosure card
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            shadowElevation = 2.dp,
            border = dosezyStrongBorder()
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Text(
                    text = stringResource(R.string.sms_consent_title),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                    text = stringResource(R.string.sms_consent_body),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        // Permission & capability card
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            shadowElevation = 2.dp,
            border = dosezyStrongBorder()
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = stringResource(if (isSupported) R.string.sms_permission_title else R.string.sms_unsupported_title),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                when {
                    !isSupported -> {
                        Text(
                            text = stringResource(R.string.sms_unsupported_body),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    hasPermission -> {
                        Text(
                            text = stringResource(R.string.sms_permission_granted),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                    else -> {
                        Text(
                            text = stringResource(R.string.sms_permission_required),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Button(
                            onClick = { permissionLauncher.launch(Manifest.permission.SEND_SMS) },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(stringResource(R.string.sms_permission_allow))
                        }
                        OutlinedButton(
                            onClick = {
                                context.startActivity(
                                    Intent(
                                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                        Uri.fromParts("package", context.packageName, null)
                                    )
                                )
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(stringResource(R.string.sms_permission_open_settings))
                        }
                    }
                }
            }
        }

        // Optional custom message & live preview card
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            shadowElevation = 2.dp,
            border = dosezyStrongBorder()
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = stringResource(R.string.sms_custom_message_title),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                OutlinedTextField(
                    value = customMessage,
                    onValueChange = { next ->
                        customMessage = next
                        SmsNotificationManager.setCustomMessage(context, userId, next)
                    },
                    enabled = userId != null,
                    label = { Text(stringResource(R.string.sms_custom_message_label)) },
                    placeholder = { Text(stringResource(R.string.sms_custom_message_placeholder)) },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    maxLines = 3,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = MaterialTheme.colorScheme.primary,
                        unfocusedBorderColor = dosezyFieldUnfocusedBorderColor()
                    )
                )

                Text(
                    text = stringResource(R.string.sms_preview_title),
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
                    border = dosezyStrongBorder()
                ) {
                    Text(
                        text = previewText,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.padding(12.dp)
                    )
                }
                Text(
                    text = stringResource(R.string.sms_preview_note),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        // Latest SMS status card
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            shadowElevation = 2.dp,
            border = dosezyStrongBorder()
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Text(
                    text = stringResource(R.string.sms_last_status_title),
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                val statusText = when (lastStatus?.status) {
                    SmsDeliveryStatus.QUEUED -> stringResource(R.string.sms_status_queued)
                    SmsDeliveryStatus.SENT -> stringResource(R.string.sms_status_sent)
                    SmsDeliveryStatus.FAILED -> stringResource(R.string.sms_status_failed)
                    SmsDeliveryStatus.DENIED -> stringResource(R.string.sms_status_denied)
                    SmsDeliveryStatus.UNSUPPORTED -> stringResource(R.string.sms_status_unsupported)
                    null -> stringResource(R.string.sms_status_none)
                }
                Text(
                    text = statusText,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        Spacer(modifier = Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
        Spacer(modifier = Modifier.height(24.dp))
    }
}

@Composable
fun SmsContactsSubpage(currentUser: User?) {
    val context = LocalContext.current
    val userId = currentUser?.userId

    var contacts by remember(userId) {
        mutableStateOf(SmsContactStore.loadContacts(context, userId))
    }
    var showAddDialog by remember { mutableStateOf(false) }
    var editingIndex by remember { mutableStateOf<Int?>(null) }
    var deletingIndex by remember { mutableStateOf<Int?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            shadowElevation = 1.dp,
            border = dosezyStrongBorder()
        ) {
            Text(
                text = stringResource(R.string.sms_contacts_sync_note),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(14.dp)
            )
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.End
        ) {
            Button(
                onClick = { showAddDialog = true },
                enabled = userId != null
            ) {
                Icon(
                    imageVector = Icons.Default.Add,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text(stringResource(R.string.sms_contacts_add))
            }
        }

        if (contacts.isEmpty()) {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                tonalElevation = 0.dp,
                shadowElevation = 1.dp,
                border = dosezyStrongBorder()
            ) {
                Text(
                    text = stringResource(R.string.sms_contacts_empty),
                    modifier = Modifier.padding(20.dp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                    style = MaterialTheme.typography.bodyMedium
                )
            }
        } else {
            contacts.forEachIndexed { index, contact ->
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.surface,
                    tonalElevation = 0.dp,
                    shadowElevation = 2.dp,
                    border = dosezyStrongBorder()
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Default.Person,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(36.dp)
                            )
                            Spacer(modifier = Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = contact.name,
                                    fontSize = 17.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                                Text(
                                    text = contact.phone,
                                    fontSize = 14.sp,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Box(
                                modifier = Modifier
                                    .size(36.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f))
                                    .clickable { editingIndex = index },
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Edit,
                                    contentDescription = stringResource(R.string.sms_contacts_edit_title),
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                            Spacer(modifier = Modifier.width(8.dp))
                            val deleteBorder = dosezyStrongBorder(color = Color(0xFFEF4444), width = 1.dp)
                            Box(
                                modifier = Modifier
                                    .size(36.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(Color(0xFFEF4444).copy(alpha = 0.12f))
                                    .then(
                                        if (deleteBorder != null) {
                                            Modifier.border(deleteBorder, RoundedCornerShape(10.dp))
                                        } else {
                                            Modifier
                                        }
                                    )
                                    .clickable { deletingIndex = index },
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Delete,
                                    contentDescription = stringResource(R.string.delete_contact_confirm),
                                    tint = Color(0xFFEF4444),
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                        }

                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .toggleable(
                                    value = contact.smsOptIn,
                                    role = Role.Switch
                                ) { optIn ->
                                    contacts = SmsContactStore.setSmsOptIn(context, userId, index, optIn)
                                },
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = stringResource(R.string.sms_contacts_opt_in_label),
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Medium,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            AppSwitch(checked = contact.smsOptIn, onCheckedChange = null)
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
        Spacer(modifier = Modifier.height(24.dp))
    }

    if (showAddDialog) {
        SmsContactEditorDialog(
            title = stringResource(R.string.personal_contacts_add_title),
            initialContact = null,
            onDismiss = { showAddDialog = false },
            onSave = { name, phone, optIn ->
                contacts = SmsContactStore.addContact(
                    context = context,
                    userId = userId,
                    name = name,
                    phone = phone.normalizeArabicDigits().trim(),
                    smsOptIn = optIn
                )
                showAddDialog = false
            }
        )
    }

    editingIndex?.let { index ->
        val existing = contacts.getOrNull(index)
        if (existing != null) {
            SmsContactEditorDialog(
                title = stringResource(R.string.sms_contacts_edit_title),
                initialContact = existing,
                onDismiss = { editingIndex = null },
                onSave = { name, phone, optIn ->
                    contacts = SmsContactStore.updateContact(
                        context = context,
                        userId = userId,
                        index = index,
                        name = name,
                        phone = phone.normalizeArabicDigits().trim(),
                        smsOptIn = optIn
                    )
                    editingIndex = null
                }
            )
        } else {
            editingIndex = null
        }
    }

    deletingIndex?.let { index ->
        AlertDialog(
            onDismissRequest = { deletingIndex = null },
            tonalElevation = 0.dp,
            containerColor = MaterialTheme.colorScheme.surface,
            title = {
                Text(
                    text = stringResource(R.string.delete_contact_title),
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface
                )
            },
            text = {
                Text(
                    text = stringResource(R.string.delete_contact_desc),
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        contacts = SmsContactStore.removeContact(context, userId, index)
                        deletingIndex = null
                    }
                ) {
                    Text(
                        text = stringResource(R.string.delete_contact_confirm),
                        color = Color(0xFFEF4444)
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { deletingIndex = null }) {
                    Text(
                        text = stringResource(R.string.delete_contact_cancel),
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        )
    }
}

@Composable
private fun SmsContactEditorDialog(
    title: String,
    initialContact: SharedContact?,
    onDismiss: () -> Unit,
    onSave: (String, String, Boolean) -> Unit
) {
    var name by remember { mutableStateOf(initialContact?.name ?: "") }
    var phone by remember { mutableStateOf(initialContact?.phone ?: "") }
    var optIn by remember { mutableStateOf(initialContact?.smsOptIn ?: false) }
    var nameTouched by remember { mutableStateOf(false) }
    var phoneTouched by remember { mutableStateOf(false) }
    val validPhone = SmsContactStore.isDialablePhone(phone)

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        title = { Text(title, fontWeight = FontWeight.Bold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = {
                        name = it
                        nameTouched = true
                    },
                    isError = nameTouched && name.isBlank(),
                    label = { Text(stringResource(R.string.personal_contacts_name_label)) },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = if (nameTouched && name.isBlank()) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                        unfocusedBorderColor = dosezyFieldUnfocusedBorderColor(isError = nameTouched && name.isBlank()),
                        errorBorderColor = MaterialTheme.colorScheme.error
                    )
                )
                OutlinedTextField(
                    value = phone,
                    onValueChange = {
                        phone = it
                        phoneTouched = true
                    },
                    isError = phoneTouched && !validPhone,
                    label = { Text(stringResource(R.string.personal_contacts_phone_label)) },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = if (phoneTouched && !validPhone) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                        unfocusedBorderColor = dosezyFieldUnfocusedBorderColor(isError = phoneTouched && !validPhone),
                        errorBorderColor = MaterialTheme.colorScheme.error
                    )
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .toggleable(value = optIn, role = Role.Switch) { optIn = it }
                        .padding(top = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = stringResource(R.string.sms_contacts_opt_in_label),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    AppSwitch(checked = optIn, onCheckedChange = null)
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSave(name.trim(), phone.trim(), optIn) },
                enabled = name.isNotBlank() && validPhone
            ) {
                Text(stringResource(R.string.personal_contacts_save))
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(stringResource(R.string.delete_contact_cancel))
            }
        }
    )
}
