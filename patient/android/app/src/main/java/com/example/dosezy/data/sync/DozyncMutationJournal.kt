package com.example.dosezy.data.sync

import androidx.sqlite.db.SupportSQLiteDatabase

/**
 * Records changes in the same SQLite transaction as patient data. Only explicitly linked IDs
 * are journaled. The queue stores identifiers and timestamps, never profile or medication payloads.
 */
internal object DozyncMutationJournal {
    private const val changes = "dozync_changes"
    private const val links = "dozync_links"

    data class Change(
        val key: String,
        val type: SyncEntityType,
        val id: String,
        val remoteProfile: String,
        val operation: SyncOperationType,
        val updatedAt: String,
        val isUndo: Boolean
    )

    fun install(db: SupportSQLiteDatabase) {
        db.beginTransaction()
        try {
            db.execSQL("CREATE TABLE IF NOT EXISTS $links (local_id TEXT PRIMARY KEY, remote_id TEXT NOT NULL)")
            db.execSQL("CREATE TABLE IF NOT EXISTS dozync_journal_pause (id INTEGER PRIMARY KEY)")
            db.execSQL("""CREATE TABLE IF NOT EXISTS $changes (
                seq INTEGER PRIMARY KEY AUTOINCREMENT, event_key TEXT NOT NULL,
                kind TEXT NOT NULL, entity_id TEXT NOT NULL, local_id TEXT NOT NULL,
                remote_id TEXT NOT NULL, operation TEXT NOT NULL, updated_at TEXT NOT NULL,
                is_undo INTEGER NOT NULL
            )""")
            db.execSQL("CREATE INDEX IF NOT EXISTS dozync_changes_entity ON $changes (kind, entity_id, local_id, seq)")
            installTriggers(db, "users", "userId", SyncEntityType.PROFILE,
                "fullName, age, gender, theme, language, timeFormat, considerLateAfter, considerMissedAfter, " +
                    "snoozeDuration, naggingRemindersEnabled, reminderType, allowDoseSkipping, allowDoseUndo")
            installTriggers(db, "medicines", "medicineId", SyncEntityType.MEDICINE,
                "medicationName, dosage, dosageUnit, timesPerDay, frequency, scheduledTimes, currentStock, " +
                    "refillThreshold, autoDeductOnTake, notes, pillShape, pillColor, startDate, endDate, " +
                    "durationDays, isArchived, customDosages, reminderType")
            installTriggers(db, "schedule_entries", "entryId", SyncEntityType.SCHEDULE_ENTRY,
                "scheduledDateTime, status, takenAt, skipReason, dosage, doseNotes")
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    private fun installTriggers(db: SupportSQLiteDatabase, table: String, id: String,
                                type: SyncEntityType, fields: String) {
        for ((event, row) in listOf("INSERT" to "NEW", "UPDATE" to "NEW", "DELETE" to "OLD")) {
            val verb = if (event == "UPDATE") "UPDATE OF $fields" else event
            val changed = if (event == "UPDATE") {
                fields.split(", ").joinToString(" OR ", prefix = " AND (", postfix = ")") {
                    "OLD.$it IS NOT NEW.$it"
                }
            } else ""
            val operation = if (event == "DELETE") "DELETE" else "UPSERT"
            val isUndo = if (event == "UPDATE" && type == SyncEntityType.SCHEDULE_ENTRY) {
                "CASE WHEN OLD.status IN ('TAKEN_ON_TIME', 'TAKEN_LATE', 'SKIPPED') AND NEW.status = 'PENDING' THEN 1 ELSE 0 END"
            } else "0"
            db.execSQL("""CREATE TRIGGER IF NOT EXISTS dozync_${table}_${event.lowercase()}
                AFTER $verb ON $table
                WHEN NOT EXISTS (SELECT 1 FROM dozync_journal_pause)$changed
                BEGIN
                  INSERT INTO $changes (event_key, kind, entity_id, local_id, remote_id, operation, updated_at, is_undo)
                  SELECT lower(hex(randomblob(16))), '${type.name}', $row.$id, local_id, remote_id, '$operation',
                    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), $isUndo FROM $links WHERE local_id = $row.userId;
                END
            """)
        }
    }

    fun link(db: SupportSQLiteDatabase, localId: String, remoteId: String, replace: Boolean = false) {
        val strategy = if (replace) "REPLACE" else "IGNORE"
        db.execSQL("INSERT OR $strategy INTO $links (local_id, remote_id) VALUES (?, ?)", arrayOf(localId, remoteId))
    }

    fun seed(db: SupportSQLiteDatabase, localId: String, includeProfile: Boolean) {
        val tables = listOf(
            Triple("users", "userId", SyncEntityType.PROFILE),
            Triple("medicines", "medicineId", SyncEntityType.MEDICINE),
            Triple("schedule_entries", "entryId", SyncEntityType.SCHEDULE_ENTRY)
        )
        for ((table, id, kind) in tables) {
            if (kind == SyncEntityType.PROFILE && !includeProfile) continue
            db.execSQL("""INSERT INTO $changes (event_key, kind, entity_id, local_id, remote_id, operation, updated_at, is_undo)
                SELECT lower(hex(randomblob(16))), '${kind.name}', t.$id, l.local_id, l.remote_id, 'UPSERT',
                    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 0
                FROM $table t JOIN $links l ON t.userId = l.local_id WHERE l.local_id = ?
            """, arrayOf(localId))
        }
    }

    fun pending(db: SupportSQLiteDatabase, profileLinks: Map<String, String>): List<Change> =
        db.query("""SELECT c.event_key, c.kind, c.entity_id, c.local_id, c.remote_id, c.operation, c.updated_at,
            (SELECT max(old.is_undo) FROM $changes old WHERE old.kind = c.kind
                AND old.entity_id = c.entity_id AND old.local_id = c.local_id) AS undo
            FROM $changes c JOIN (SELECT max(seq) AS last_seq FROM $changes GROUP BY kind, entity_id, local_id) newest
            ON c.seq = newest.last_seq
            ORDER BY CASE c.operation WHEN 'UPSERT' THEN 0 ELSE 1 END,
                CASE c.kind WHEN 'PROFILE' THEN 0 WHEN 'MEDICINE' THEN 1 ELSE 2 END, c.seq
        """).use { rows ->
            buildList {
                while (rows.moveToNext()) {
                    val local = rows.getString(3)
                    val remote = rows.getString(4)
                    if (profileLinks[local] != remote) continue
                    add(Change(rows.getString(0), SyncEntityType.valueOf(rows.getString(1)),
                        rows.getString(2), remote, SyncOperationType.valueOf(rows.getString(5)),
                        rows.getString(6), rows.getInt(7) != 0))
                }
            }
        }

    fun removeStaged(db: SupportSQLiteDatabase, key: String) {
        db.execSQL("""DELETE FROM $changes WHERE seq <= (SELECT seq FROM $changes WHERE event_key = ?)
            AND (kind, entity_id, local_id) = (SELECT kind, entity_id, local_id FROM $changes WHERE event_key = ?)
        """, arrayOf(key, key))
    }

    fun pause(db: SupportSQLiteDatabase) = db.execSQL("INSERT INTO dozync_journal_pause (id) VALUES (1)")

    fun resume(db: SupportSQLiteDatabase) = db.execSQL("DELETE FROM dozync_journal_pause")
}
