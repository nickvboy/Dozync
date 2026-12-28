/*
 * Copyright (c) 2026 Saad <reach.saad@outlook.com> (@saad2134)
 * Licensed under the MIT License. See LICENSE in the project root for license information.
 */

package com.example.dosezy.ui.subscreens.preferences

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.dosezy.R
import com.example.dosezy.data.model.Language
import com.example.dosezy.data.model.TimeFormat
import com.example.dosezy.data.model.User
import com.example.dosezy.notifications.photo.PhotoConfirmation
import com.example.dosezy.ui.components.AppSwitch
import com.example.dosezy.ui.components.PreferenceItem
import com.example.dosezy.ui.theme.dosezyStrongBorder
import com.example.dosezy.utils.LocaleHelper
import com.example.dosezy.utils.TimeFormatUtils

fun LazyListScope.generalPreferencesSection(
    currentUser: User?,
    onLanguageClick: () -> Unit,
    onTimeFormatClick: () -> Unit,
    searchQuery: String = "",
    showHeader: Boolean = true
) {
    val query = searchQuery.trim()

    item {
        val context = androidx.compose.ui.platform.LocalContext.current
        val sysLangName = LocaleHelper.getSystemLanguageDisplayName(context)
        val langTitle = stringResource(R.string.pref_language)
        val langValue = currentUser?.language?.let {
            when (it) {
                Language.SYSTEM -> "${stringResource(R.string.system_default)} ($sysLangName)"
                Language.ENGLISH -> "English"
                Language.SPANISH -> "Español"
                Language.HINDI -> "हिन्दी"
                Language.CHINESE -> "中文"
                Language.PORTUGUESE -> "Português"
                Language.ARABIC -> "العربية"
                Language.FRENCH -> "Français"
                Language.GERMAN -> "Deutsch"
                Language.JAPANESE -> "日本語"
                Language.RUSSIAN -> "Русский"
                Language.ITALIAN -> "Italiano"
                Language.BENGALI -> "বাংলা"
            }
        } ?: "${stringResource(R.string.system_default)} ($sysLangName)"

        val sysTimeFormatName = if (TimeFormatUtils.is24Hour(TimeFormat.SYSTEM, context)) {
            stringResource(R.string.time_format_24)
        } else {
            stringResource(R.string.time_format_12)
        }
        val timeFormatTitle = stringResource(R.string.pref_time_format)
        val timeFormatValue = when (currentUser?.timeFormat ?: TimeFormat.SYSTEM) {
            TimeFormat.SYSTEM -> "${stringResource(R.string.system_default)} ($sysTimeFormatName)"
            TimeFormat.HOUR_12 -> stringResource(R.string.time_format_12)
            TimeFormat.HOUR_24 -> stringResource(R.string.time_format_24)
        }

        val matchesLang = query.isEmpty() ||
            langTitle.contains(query, ignoreCase = true) ||
            langValue.contains(query, ignoreCase = true)
        val matchesTimeFormat = query.isEmpty() ||
            timeFormatTitle.contains(query, ignoreCase = true) ||
            timeFormatValue.contains(query, ignoreCase = true)
        val photoTitle = stringResource(R.string.pref_require_take_photo)
        val photoDescription = stringResource(R.string.pref_require_take_photo_description)
        val matchesPhoto = query.isEmpty() ||
            photoTitle.contains(query, ignoreCase = true) ||
            photoDescription.contains(query, ignoreCase = true)

        if (matchesLang || matchesTimeFormat || matchesPhoto) {
            Column {
                if (showHeader) {
                    Text(
                        text = stringResource(R.string.pref_section_general),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp)
                    )
                }
                if (matchesLang) {
                    PreferenceItem(
                        title = langTitle,
                        currentValue = langValue,
                        iconName = "language",
                        onClick = onLanguageClick
                    )
                }
                if (matchesTimeFormat) {
                    PreferenceItem(
                        title = timeFormatTitle,
                        currentValue = timeFormatValue,
                        iconName = "schedule",
                        onClick = onTimeFormatClick
                    )
                }
                if (matchesPhoto) {
                    var required by remember { mutableStateOf(PhotoConfirmation.isEnabled(context)) }
                    Surface(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                        shape = RoundedCornerShape(16.dp),
                        color = MaterialTheme.colorScheme.surface,
                        tonalElevation = 0.dp,
                        shadowElevation = 2.dp,
                        border = dosezyStrongBorder()
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .toggleable(required, role = Role.Switch) { enabled ->
                                    PhotoConfirmation.setEnabled(context, enabled)
                                    required = enabled
                                }
                                .padding(16.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(
                                modifier = Modifier.weight(1f).padding(end = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(16.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.PhotoCamera,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(36.dp)
                                )
                                Column {
                                    Text(
                                        text = photoTitle,
                                        fontSize = 18.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = MaterialTheme.colorScheme.onSurface
                                    )
                                    Text(
                                        text = photoDescription,
                                        fontSize = 14.sp,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                            AppSwitch(checked = required, onCheckedChange = null)
                        }
                    }
                }
            }
        }
    }
}
