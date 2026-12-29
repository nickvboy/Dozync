package com.example.dosezy.notifications.sms

import android.Manifest
import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.dosezy.data.model.Gender
import com.example.dosezy.data.model.Language
import com.example.dosezy.data.model.TimeFormat
import com.example.dosezy.data.model.User
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.LocalDateTime

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SmsNotificationManagerTest {
    private lateinit var app: Application
    private val user = User(
        userId = "user-sms-qa",
        fullName = "Alice Tester",
        age = 30,
        gender = Gender.FEMALE,
        contactNumber = "555-0100",
        timeFormat = TimeFormat.HOUR_12,
        language = Language.ENGLISH
    )

    private data class CapturedSms(
        val dispatchId: String,
        val approvalKey: String,
        val recipientName: String,
        val recipientPhone: String,
        val body: String
    )

    private class FakeTransport(
        var supported: Boolean = true,
        var outcome: SmsSendOutcome = SmsSendOutcome.SENT
    ) : SmsTransport {
        val sent = mutableListOf<CapturedSms>()
        override fun isSupported(context: Context): Boolean = supported
        override fun send(
            context: Context,
            dispatchId: String,
            approvalKey: String,
            recipientName: String,
            recipientPhone: String,
            body: String
        ): SmsSendOutcome {
            sent.add(CapturedSms(dispatchId, approvalKey, recipientName, recipientPhone, body))
            return outcome
        }
    }

    @Before
    fun setUp() {
        app = ApplicationProvider.getApplicationContext()
        app.getSharedPreferences("emergency_contacts", Context.MODE_PRIVATE).edit().clear().commit()
        app.getSharedPreferences(SmsNotificationManager.PREFS_NAME, Context.MODE_PRIVATE).edit().clear().commit()
        SmsNotificationManager.transportOverride = null
    }

    @After
    fun tearDown() {
        SmsNotificationManager.transportOverride = null
    }

    @Test
    fun manualDraftContainsOnlyUniqueOptedInNumbersAndUsesSharedBodyWithoutPermission() {
        SmsContactStore.saveContacts(app, user.userId, listOf(
            SharedContact(name = "One", phone = "202-555-0101", smsOptIn = true),
            SharedContact(name = "Duplicate", phone = "(202) 555-0101", smsOptIn = true),
            SharedContact(name = "Two", phone = "202-555-0102", smsOptIn = true),
            SharedContact(name = "Excluded", phone = "202-555-0103")
        ))
        val at = LocalDateTime.of(2026, 12, 28, 18, 42)
        assertEquals(null, SmsNotificationManager.approvalDraft(app, user, at))
        SmsNotificationManager.setEnabled(app, user.userId, true)
        SmsNotificationManager.setDraftEnabled(app, user.userId, true)
        SmsNotificationManager.setCustomMessage(app, user.userId, "All set")
        val draft = checkNotNull(SmsNotificationManager.approvalDraft(app, user, at))
        assertFalse(SmsNotificationManager.hasSmsPermission(app))
        assertFalse(SmsNotificationManager.isEnabled(app, user.userId))
        assertEquals(android.content.Intent.ACTION_SENDTO, draft.action)
        assertEquals("smsto:2025550101;2025550102", draft.dataString)
        assertEquals("Hello, Alice took their pill dose at 6:42 PM\nAll set", draft.getStringExtra("sms_body"))
        SmsNotificationManager.setEnabled(app, user.userId, true)
        assertFalse(SmsNotificationManager.isDraftEnabled(app, user.userId))
        assertEquals(null, SmsNotificationManager.approvalDraft(app, user, at))
    }

    @Test
    fun manualModeOffersNoDraftWithoutOptedInContacts() {
        SmsNotificationManager.setDraftEnabled(app, user.userId, true)
        SmsContactStore.saveContacts(app, user.userId, listOf(SharedContact(name = "Excluded", phone = "2025550101")))
        assertEquals(null, SmsNotificationManager.approvalDraft(app, user, LocalDateTime.now()))
    }

    @Test
    fun emergencyContactsSyncAndDefaultOptOut() {
        app.getSharedPreferences("emergency_contacts", Context.MODE_PRIVATE)
            .edit()
            .putString("contacts_json_${user.userId}", """[{"name":"Caregiver","phone":"555-0101"}]""")
            .commit()

        val loaded = SmsContactStore.loadContacts(app, user.userId)
        assertEquals(1, loaded.size)
        assertEquals("Caregiver", loaded[0].name)
        assertFalse(loaded[0].smsOptIn)
        assertTrue(SmsContactStore.optedInRecipients(app, user.userId).isEmpty())

        SmsContactStore.setSmsOptIn(app, user.userId, 0, true)
        SmsContactStore.addContact(app, user.userId, "Caregiver Dup", "(555) 0101", smsOptIn = true)

        val recipients = SmsContactStore.optedInRecipients(app, user.userId)
        assertEquals(1, recipients.size)
        assertEquals("555-0101", recipients[0].phone)
    }

    @Test
    fun formatsFixedHeaderWithFirstNamePreferredTimeAndOptionalCustomLine() {
        val approvalTime = LocalDateTime.of(2026, 12, 28, 18, 5)
        val default12h = SmsNotificationManager.formatApprovalMessage(app, user, approvalTime, "")
        assertEquals("Hello, Alice took their pill dose at 6:05 PM", default12h)

        val custom12h = SmsNotificationManager.formatApprovalMessage(app, user, approvalTime, "  Feeling great  ")
        assertEquals("Hello, Alice took their pill dose at 6:05 PM\nFeeling great", custom12h)

        val user24h = user.copy(timeFormat = TimeFormat.HOUR_24)
        val default24h = SmsNotificationManager.formatApprovalMessage(app, user24h, approvalTime, null)
        assertEquals("Hello, Alice took their pill dose at 18:05", default24h)
    }

    @Test
    fun disabledMasterOrOptedOutContactSendsNothing() {
        val fake = FakeTransport()
        SmsNotificationManager.transportOverride = fake
        shadowOf(app).grantPermissions(Manifest.permission.SEND_SMS)
        SmsContactStore.addContact(app, user.userId, "Caregiver", "555-0101", smsOptIn = true)

        val offSummary = SmsNotificationManager.dispatchApprovalSms(app, user, listOf("e1"))
        assertEquals(0, offSummary.sent)
        assertTrue(fake.sent.isEmpty())

        SmsNotificationManager.setEnabled(app, user.userId, true)
        SmsContactStore.setSmsOptIn(app, user.userId, 0, false)
        val optedOutSummary = SmsNotificationManager.dispatchApprovalSms(app, user, listOf("e1"))
        assertEquals(0, optedOutSummary.sent)
        assertTrue(fake.sent.isEmpty())
    }

    @Test
    fun permissionDeniedAndUnsupportedReportStatusWithoutSending() {
        val fake = FakeTransport()
        SmsNotificationManager.transportOverride = fake
        SmsNotificationManager.setEnabled(app, user.userId, true)
        SmsContactStore.addContact(app, user.userId, "Caregiver", "555-0101", smsOptIn = true)

        // Permission not granted
        val deniedSummary = SmsNotificationManager.dispatchApprovalSms(app, user, listOf("e1"))
        assertTrue(deniedSummary.denied)
        assertEquals(SmsDeliveryStatus.DENIED, SmsNotificationManager.getLastStatus(app, user.userId)?.status)
        assertTrue(fake.sent.isEmpty())

        // Grant permission, simulate unsupported telephony
        shadowOf(app).grantPermissions(Manifest.permission.SEND_SMS)
        fake.supported = false
        val unsupportedSummary = SmsNotificationManager.dispatchApprovalSms(app, user, listOf("e1"))
        assertTrue(unsupportedSummary.unsupported)
        assertEquals(SmsDeliveryStatus.UNSUPPORTED, SmsNotificationManager.getLastStatus(app, user.userId)?.status)
        assertTrue(fake.sent.isEmpty())
    }

    @Test
    fun deduplicatesGroupedAlarmsAndRepeatsAndTracksQueuedSentFailed() {
        val fake = FakeTransport(outcome = SmsSendOutcome.QUEUED)
        SmsNotificationManager.transportOverride = fake
        shadowOf(app).grantPermissions(Manifest.permission.SEND_SMS)
        SmsNotificationManager.setEnabled(app, user.userId, true)
        SmsNotificationManager.setCustomMessage(app, user.userId, "All set!")
        SmsContactStore.addContact(app, user.userId, "Caregiver A", "555-0101", smsOptIn = true)
        SmsContactStore.addContact(app, user.userId, "Caregiver B", "555-0102", smsOptIn = false)

        val approvalTime = LocalDateTime.of(2026, 12, 28, 19, 30)
        val first = SmsNotificationManager.dispatchApprovalSms(
            app,
            user,
            listOf("entry_b", "entry_a"),
            approvalTime
        )
        assertEquals(1, first.queued)
        assertEquals(0, first.sent)
        assertEquals(SmsDeliveryStatus.QUEUED, SmsNotificationManager.getLastStatus(app, user.userId)?.status)
        assertEquals(1, fake.sent.size)
        assertEquals("Hello, Alice took their pill dose at 7:30 PM\nAll set!", fake.sent[0].body)

        // Repeat with reordered IDs -> deduplicated
        val repeat = SmsNotificationManager.dispatchApprovalSms(
            app,
            user,
            listOf("entry_a", "entry_b"),
            approvalTime
        )
        assertEquals(0, repeat.queued)
        assertEquals(1, repeat.skippedDuplicates)
        assertEquals(1, fake.sent.size)

        // Carrier reports SENT
        val dedupKey = "${fake.sent[0].approvalKey}|5550101"
        SmsNotificationManager.markDeliveryResult(
            context = app,
            userId = user.userId,
            dedupKey = dedupKey,
            dispatchId = fake.sent[0].dispatchId,
            sent = true
        )
        assertEquals(SmsDeliveryStatus.SENT, SmsNotificationManager.getLastStatus(app, user.userId)?.status)

        // New approval where transport fails
        fake.outcome = SmsSendOutcome.FAILED
        val failed = SmsNotificationManager.dispatchApprovalSms(app, user, listOf("entry_c"), approvalTime)
        assertEquals(1, failed.failed)
        assertEquals(SmsDeliveryStatus.FAILED, SmsNotificationManager.getLastStatus(app, user.userId)?.status)
    }
}
