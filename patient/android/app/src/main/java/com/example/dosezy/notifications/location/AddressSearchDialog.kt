package com.example.dosezy.notifications.location

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.example.dosezy.R
import kotlinx.coroutines.delay

@Composable
internal fun AddressSearchDialog(onDismiss: () -> Unit, onSelect: (AddressSuggestion) -> Unit) {
    var consent by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    val search = query.trim()
    var results by remember(search) { mutableStateOf<List<AddressSuggestion>?>(null) }
    var failed by remember(search) { mutableStateOf(false) }

    LaunchedEffect(consent, search) {
        if (!consent || search.length < 3) return@LaunchedEffect
        delay(650)
        val found = PhotonAddressSearch.search(search)
        if (found == null) failed = true else results = found
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
        title = { Text(stringResource(R.string.location_address_search)) },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text(stringResource(R.string.location_address_disclosure))
                if (consent) {
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it.take(160) },
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        label = { Text(stringResource(R.string.location_address_query)) }
                    )
                    if (search.length >= 3) {
                        val matches = results
                        when {
                            failed -> Text(stringResource(R.string.location_address_unavailable))
                            matches == null -> Text(stringResource(R.string.location_address_searching))
                            matches.isEmpty() -> Text(stringResource(R.string.location_address_empty))
                            else -> matches.forEach { suggestion ->
                                TextButton(onClick = { onSelect(suggestion) }, modifier = Modifier.fillMaxWidth()) {
                                    Text(suggestion.label)
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            if (!consent) {
                TextButton(onClick = { consent = true }) {
                    Text(stringResource(R.string.location_address_consent))
                }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } }
    )
}
