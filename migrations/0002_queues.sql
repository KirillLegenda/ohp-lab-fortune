CREATE TABLE IF NOT EXISTS queues (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('subject', 'event')),
  subject TEXT CHECK (subject IN ('op', 'discrete', 'algorithms')),
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  event_date TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(telegram_id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  archived_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS queues_unique_active ON queues(normalized_title, event_date) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS queue_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  queue_id TEXT NOT NULL REFERENCES queues(id),
  telegram_id TEXT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  work_type TEXT NOT NULL CHECK (work_type IN ('lab', 'homework', 'test', 'other')),
  lab_number INTEGER CHECK (lab_number BETWEEN 1 AND 99),
  work_details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'completed', 'left')),
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK ((work_type = 'lab' AND lab_number IS NOT NULL) OR (work_type <> 'lab' AND lab_number IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS queue_entries_one_active ON queue_entries(queue_id, telegram_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS queue_entries_order ON queue_entries(queue_id, status, id);

INSERT OR IGNORE INTO queues (id, kind, subject, title, normalized_title, created_at) VALUES
  ('op', 'subject', 'op', 'Основы программирования', 'основы программирования', 0),
  ('discrete', 'subject', 'discrete', 'Дискретная математика', 'дискретная математика', 0),
  ('algorithms', 'subject', 'algorithms', 'Алгоритмы', 'алгоритмы', 0);
