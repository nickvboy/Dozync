package com.example.dosezy.data.sync

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.io.File

/**
 * Durable SQLite-backed outbox stored in noBackupFilesDir (excluded from cloud backups and
 * isolated from DosezyDatabase v23 schema/backup ZIPs).
 * Survives process death, reboots, and extended offline periods.
 */
class DozyncSyncOutboxStore private constructor(
    context: Context,
    dbPath: String
) : SQLiteOpenHelper(context.applicationContext, dbPath, null, DB_VERSION) {

    companion object {
        private const val DB_VERSION = 1
        private const val TABLE = "sync_outbox"
        private const val MAX_BACKOFF_MS = 300_000L // 5 minutes
        private const val BASE_BACKOFF_MS = 15_000L // 15 seconds

        @Volatile
        private var instance: DozyncSyncOutboxStore? = null
        @Volatile
        private var instancePath: String? = null

        fun getInstance(context: Context): DozyncSyncOutboxStore {
            val dir = File(context.applicationContext.noBackupFilesDir, "dozync-sync")
            if (!dir.exists()) dir.mkdirs()
            val path = File(dir, "portal_outbox.db").absolutePath
            val current = instance
            if (current != null && instancePath == path) return current
            return synchronized(this) {
                val again = instance
                if (again != null && instancePath == path) {
                    again
                } else {
                    runCatching { again?.close() }
                    DozyncSyncOutboxStore(context, path).also {
                        instance = it
                        instancePath = path
                    }
                }
            }
        }

        internal fun resetInstanceForTest() {
            synchronized(this) {
                runCatching { instance?.close() }
                instance = null
                instancePath = null
            }
        }

        internal fun createForTest(context: Context, dbFile: File): DozyncSyncOutboxStore {
            return DozyncSyncOutboxStore(context, dbFile.absolutePath)
        }

        fun computeBackoffDelayMs(retryCount: Int): Long {
            val shift = retryCount.coerceIn(0, 5)
            return (BASE_BACKOFF_MS shl shift).coerceAtMost(MAX_BACKOFF_MS)
        }
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS $TABLE (
                idempotency_key TEXT PRIMARY KEY NOT NULL,
                entity_type TEXT NOT NULL,
                entity_id TEXT NOT NULL,
                operation TEXT NOT NULL,
                payload_json TEXT,
                client_updated_at TEXT NOT NULL,
                base_revision INTEGER,
                retry_count INTEGER NOT NULL DEFAULT 0,
                next_retry_at_ms INTEGER NOT NULL DEFAULT 0,
                last_error TEXT,
                created_at_ms INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_sync_outbox_due ON $TABLE (next_retry_at_ms, created_at_ms)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    @Synchronized
    fun enqueue(item: SyncOutboxItem, preserveExisting: Boolean = false) {
        val values = ContentValues().apply {
            put("idempotency_key", item.idempotencyKey)
            put("entity_type", item.entityType.name)
            put("entity_id", item.entityId)
            put("operation", item.operation.name)
            if (item.payloadJson != null) put("payload_json", item.payloadJson) else putNull("payload_json")
            put("client_updated_at", item.clientUpdatedAtIso)
            if (item.baseRevision != null) put("base_revision", item.baseRevision) else putNull("base_revision")
            put("retry_count", item.retryCount)
            put("next_retry_at_ms", item.nextRetryAtMs)
            if (item.lastError != null) put("last_error", item.lastError) else putNull("last_error")
            put("created_at_ms", item.createdAtMs)
        }
        writableDatabase.insertWithOnConflict(TABLE, null, values,
            if (preserveExisting) SQLiteDatabase.CONFLICT_IGNORE else SQLiteDatabase.CONFLICT_REPLACE)
    }

    @Synchronized
    fun getDueItems(nowMs: Long = System.currentTimeMillis(), limit: Int = 200): List<SyncOutboxItem> {
        val items = mutableListOf<SyncOutboxItem>()
        readableDatabase.query(
            TABLE,
            null,
            null,
            null,
            null,
            null,
            "rowid ASC",
            limit.toString()
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val retryAt = cursor.getLong(cursor.getColumnIndexOrThrow("next_retry_at_ms"))
                // A dependent medicine or dose must not pass a deferred parent mutation.
                if (retryAt > nowMs) break
                val baseRevIdx = cursor.getColumnIndexOrThrow("base_revision")
                val payloadIdx = cursor.getColumnIndexOrThrow("payload_json")
                val errIdx = cursor.getColumnIndexOrThrow("last_error")
                items.add(
                    SyncOutboxItem(
                        idempotencyKey = cursor.getString(cursor.getColumnIndexOrThrow("idempotency_key")),
                        entityType = SyncEntityType.valueOf(cursor.getString(cursor.getColumnIndexOrThrow("entity_type"))),
                        entityId = cursor.getString(cursor.getColumnIndexOrThrow("entity_id")),
                        operation = SyncOperationType.valueOf(cursor.getString(cursor.getColumnIndexOrThrow("operation"))),
                        payloadJson = if (cursor.isNull(payloadIdx)) null else cursor.getString(payloadIdx),
                        clientUpdatedAtIso = cursor.getString(cursor.getColumnIndexOrThrow("client_updated_at")),
                        baseRevision = if (cursor.isNull(baseRevIdx)) null else cursor.getInt(baseRevIdx),
                        retryCount = cursor.getInt(cursor.getColumnIndexOrThrow("retry_count")),
                        nextRetryAtMs = retryAt,
                        lastError = if (cursor.isNull(errIdx)) null else cursor.getString(errIdx),
                        createdAtMs = cursor.getLong(cursor.getColumnIndexOrThrow("created_at_ms"))
                    )
                )
            }
        }
        return items
    }

    @Synchronized
    fun pendingEntities(excluding: Set<String>): Set<Pair<SyncEntityType, String>> =
        readableDatabase.query(TABLE, arrayOf("idempotency_key", "entity_type", "entity_id"),
            null, null, null, null, null).use { rows ->
            buildSet {
                while (rows.moveToNext()) {
                    if (rows.getString(0) !in excluding) add(SyncEntityType.valueOf(rows.getString(1)) to rows.getString(2))
                }
            }
        }

    @Synchronized
    fun markAcknowledged(idempotencyKeys: Collection<String>) {
        if (idempotencyKeys.isEmpty()) return
        val db = writableDatabase
        db.beginTransaction()
        try {
            for (key in idempotencyKeys) {
                db.delete(TABLE, "idempotency_key = ?", arrayOf(key))
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun recordRetryFailure(idempotencyKeys: Collection<String>, errorSummary: String, nowMs: Long = System.currentTimeMillis()) {
        if (idempotencyKeys.isEmpty()) return
        val db = writableDatabase
        db.beginTransaction()
        try {
            for (key in idempotencyKeys) {
                var currentRetries = 0
                db.query(TABLE, arrayOf("retry_count"), "idempotency_key = ?", arrayOf(key), null, null, null).use { c ->
                    if (c.moveToFirst()) currentRetries = c.getInt(0)
                }
                val nextRetry = nowMs + computeBackoffDelayMs(currentRetries)
                val values = ContentValues().apply {
                    put("retry_count", currentRetries + 1)
                    put("next_retry_at_ms", nextRetry)
                    put("last_error", errorSummary.take(180))
                }
                db.update(TABLE, values, "idempotency_key = ?", arrayOf(key))
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun pendingCount(): Int {
        readableDatabase.rawQuery("SELECT COUNT(*) FROM $TABLE", null).use { c ->
            return if (c.moveToFirst()) c.getInt(0) else 0
        }
    }

    @Synchronized
    fun clearAll() {
        writableDatabase.delete(TABLE, null, null)
    }
}
