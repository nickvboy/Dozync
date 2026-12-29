package com.example.dosezy.notifications.sms

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Internal non-exported receiver updating queued SMS dispatches to SENT or FAILED
 * once the carrier SMS stack reports transmission result.
 */
class SmsSentStatusReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != SmsNotificationManager.ACTION_SMS_SENT_STATUS) return
        val dispatchId = intent.getStringExtra(SmsNotificationManager.EXTRA_DISPATCH_ID)
        val dedupKey = intent.getStringExtra(SmsNotificationManager.EXTRA_DEDUP_KEY)
        val userId = intent.getStringExtra(SmsNotificationManager.EXTRA_USER_ID)
        val sent = resultCode == Activity.RESULT_OK
        val detail = if (sent) "OK" else "resultCode=$resultCode"
        SmsNotificationManager.markDeliveryResult(
            context = context,
            userId = userId,
            dedupKey = dedupKey,
            dispatchId = dispatchId,
            sent = sent,
            detail = detail
        )
    }
}
