CREATE TABLE IF NOT EXISTS grade_sync_state (
  source_id TEXT PRIMARY KEY,
  last_attempt_at INTEGER NOT NULL DEFAULT 0,
  last_success_at INTEGER NOT NULL DEFAULT 0,
  last_run_day TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  completed_count INTEGER NOT NULL DEFAULT 0,
  changed_students INTEGER NOT NULL DEFAULT 0,
  snapshot_count INTEGER NOT NULL DEFAULT 0,
  lock_owner TEXT NOT NULL DEFAULT '',
  lock_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS grade_snapshots (
  source_id TEXT NOT NULL REFERENCES grade_sync_state(source_id),
  student_id TEXT NOT NULL,
  scores_json TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  PRIMARY KEY (source_id, student_id)
);
CREATE TABLE IF NOT EXISTS grade_completions (
  entry_id INTEGER PRIMARY KEY REFERENCES queue_entries(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  changed_fields_json TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  run_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS grade_completions_run ON grade_completions(run_id);
