-- Only anonymous spin identifiers; no accounts or queue records are changed.
CREATE TABLE IF NOT EXISTS vladdrop_stats (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  started_at INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT OR IGNORE INTO vladdrop_stats (id) VALUES (1);
CREATE TABLE IF NOT EXISTS vladdrop_spins (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TRIGGER IF NOT EXISTS vladdrop_count_spin
AFTER INSERT ON vladdrop_spins BEGIN
  UPDATE vladdrop_stats SET total = total + 1 WHERE id = 1;
END;
