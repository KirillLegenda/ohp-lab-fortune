-- Imported participants reserve a place without creating an unverified account.
-- Preserve entry IDs, completion audit and the AUTOINCREMENT high-water mark.
CREATE TABLE queue_entries_import_upgrade (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  queue_id TEXT NOT NULL REFERENCES queues(id),
  telegram_id TEXT REFERENCES users(telegram_id) ON DELETE CASCADE,
  work_type TEXT NOT NULL CHECK (work_type IN ('lab', 'homework', 'test', 'other')),
  lab_number INTEGER CHECK (lab_number BETWEEN 1 AND 99),
  work_details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'completed', 'left')),
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  import_key TEXT UNIQUE,
  imported_username TEXT NOT NULL DEFAULT '',
  imported_first_name TEXT NOT NULL DEFAULT '',
  imported_last_name TEXT NOT NULL DEFAULT '',
  CHECK (telegram_id IS NOT NULL OR (import_key IS NOT NULL AND imported_username <> '' AND imported_first_name <> '' AND imported_last_name <> '')),
  CHECK ((work_type = 'lab' AND lab_number IS NOT NULL) OR (work_type <> 'lab' AND lab_number IS NULL))
);
INSERT INTO queue_entries_import_upgrade (id, queue_id, telegram_id, work_type, lab_number, work_details, status, created_at, finished_at)
  SELECT id, queue_id, telegram_id, work_type, lab_number, work_details, status, created_at, finished_at FROM queue_entries;
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'queue_entries'), 0))
  WHERE name = 'queue_entries_import_upgrade';
CREATE TABLE queue_import_completion_backup AS SELECT * FROM grade_completions;
DROP TABLE grade_completions;
DROP TABLE queue_entries;
ALTER TABLE queue_entries_import_upgrade RENAME TO queue_entries;
CREATE UNIQUE INDEX queue_entries_one_active ON queue_entries(queue_id, telegram_id) WHERE status = 'waiting';
CREATE UNIQUE INDEX queue_entries_one_imported_active ON queue_entries(queue_id, imported_username)
  WHERE status = 'waiting' AND imported_username <> '';
CREATE INDEX queue_entries_order ON queue_entries(queue_id, status, id);
CREATE TABLE grade_completions (
  entry_id INTEGER PRIMARY KEY REFERENCES queue_entries(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  changed_fields_json TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  run_id TEXT NOT NULL
);
INSERT INTO grade_completions SELECT * FROM queue_import_completion_backup;
DROP TABLE queue_import_completion_backup;
CREATE INDEX grade_completions_run ON grade_completions(run_id);
CREATE TABLE queue_import_batches (
  id TEXT PRIMARY KEY,
  source_url TEXT NOT NULL,
  imported_at INTEGER NOT NULL,
  entry_count INTEGER NOT NULL
);
