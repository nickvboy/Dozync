package com.example.dosezy.notifications.sms

import android.content.Context
import com.example.dosezy.data.model.normalizeArabicDigits
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

data class SharedContact(
    val id: String = UUID.randomUUID().toString(),
    val name: String,
    val phone: String,
    val smsOptIn: Boolean = false
)

/**
 * Shared persistence for Emergency Contacts and SMS Contacts.
 * Uses the existing `emergency_contacts` SharedPreferences and `contacts_json_<userId>` key
 * so both screens stay in sync without breaking existing emergency contact data.
 */
object SmsContactStore {
    private const val PREFS_NAME = "emergency_contacts"
    private const val LEGACY_KEY = "contacts_json"
    private const val DEFAULT_KEY = "contacts_json_default"

    fun normalizePhone(raw: String): String {
        val normalized = raw.normalizeArabicDigits().trim()
        val hasLeadingPlus = normalized.startsWith("+")
        val digits = buildString {
            for (ch in normalized) {
                if (ch in '0'..'9') append(ch)
            }
        }
        return if (digits.isEmpty()) "" else if (hasLeadingPlus) "+$digits" else digits
    }

    fun isDialablePhone(raw: String): Boolean =
        raw.normalizeArabicDigits().any { it in '0'..'9' || it in "*#+" }

    fun loadContacts(context: Context, userId: String?): List<SharedContact> {
        if (userId.isNullOrBlank()) return emptyList()
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val userKey = "contacts_json_$userId"
        var saved = prefs.getString(userKey, null)
        // Guard: Migrate legacy contacts_json once into active profile; never fall back to contacts_json_default.
        if (saved == null) {
            saved = prefs.getString(LEGACY_KEY, null)
            if (saved != null) {
                prefs.edit().putString(userKey, saved).remove(LEGACY_KEY).remove(DEFAULT_KEY).apply()
            }
        }
        if (saved.isNullOrBlank()) return emptyList()
        return parseContactsJson(saved)
    }

    fun saveContacts(context: Context, userId: String?, contacts: List<SharedContact>) {
        if (userId.isNullOrBlank()) return
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val userKey = "contacts_json_$userId"
        prefs.edit()
            .putString(userKey, toContactsJson(contacts))
            .remove(DEFAULT_KEY)
            .apply()
    }

    fun addContact(
        context: Context,
        userId: String?,
        name: String,
        phone: String,
        smsOptIn: Boolean = false
    ): List<SharedContact> {
        if (userId.isNullOrBlank()) return emptyList()
        val trimmedName = name.trim()
        val trimmedPhone = phone.trim()
        if (trimmedName.isEmpty() || !isDialablePhone(trimmedPhone)) {
            return loadContacts(context, userId)
        }
        val updated = loadContacts(context, userId) + SharedContact(
            id = UUID.randomUUID().toString(),
            name = trimmedName,
            phone = trimmedPhone,
            smsOptIn = smsOptIn
        )
        saveContacts(context, userId, updated)
        return updated
    }

    fun updateContact(
        context: Context,
        userId: String?,
        index: Int,
        name: String,
        phone: String,
        smsOptIn: Boolean
    ): List<SharedContact> {
        if (userId.isNullOrBlank()) return emptyList()
        val current = loadContacts(context, userId).toMutableList()
        if (index !in current.indices) return current
        val trimmedName = name.trim()
        val trimmedPhone = phone.trim()
        if (trimmedName.isEmpty() || !isDialablePhone(trimmedPhone)) return current
        current[index] = current[index].copy(
            name = trimmedName,
            phone = trimmedPhone,
            smsOptIn = smsOptIn
        )
        saveContacts(context, userId, current)
        return current
    }

    fun setSmsOptIn(
        context: Context,
        userId: String?,
        index: Int,
        optIn: Boolean
    ): List<SharedContact> {
        if (userId.isNullOrBlank()) return emptyList()
        val current = loadContacts(context, userId).toMutableList()
        if (index !in current.indices) return current
        current[index] = current[index].copy(smsOptIn = optIn)
        saveContacts(context, userId, current)
        return current
    }

    fun removeContact(context: Context, userId: String?, index: Int): List<SharedContact> {
        if (userId.isNullOrBlank()) return emptyList()
        val current = loadContacts(context, userId).toMutableList()
        if (index !in current.indices) return current
        current.removeAt(index)
        saveContacts(context, userId, current)
        return current
    }

    fun optedInRecipients(context: Context, userId: String?): List<SharedContact> {
        val seen = HashSet<String>()
        return loadContacts(context, userId).filter { contact ->
            if (!contact.smsOptIn) return@filter false
            val norm = normalizePhone(contact.phone)
            norm.isNotEmpty() && seen.add(norm)
        }
    }

    internal fun parseContactsJson(json: String): List<SharedContact> {
        val list = mutableListOf<SharedContact>()
        try {
            val arr = JSONArray(json)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val name = obj.optString("name", "")
                val phone = obj.optString("phone", "")
                if (name.isBlank() && phone.isBlank()) continue
                val id = obj.optString("id", "").ifBlank { UUID.randomUUID().toString() }
                val smsOptIn = obj.optBoolean("smsOptIn", false)
                list.add(SharedContact(id = id, name = name, phone = phone, smsOptIn = smsOptIn))
            }
        } catch (_: Exception) {
        }
        return list
    }

    internal fun toContactsJson(contacts: List<SharedContact>): String {
        val arr = JSONArray()
        contacts.forEach { contact ->
            val obj = JSONObject()
            obj.put("id", contact.id)
            obj.put("name", contact.name)
            obj.put("phone", contact.phone)
            obj.put("smsOptIn", contact.smsOptIn)
            arr.put(obj)
        }
        return arr.toString()
    }
}
