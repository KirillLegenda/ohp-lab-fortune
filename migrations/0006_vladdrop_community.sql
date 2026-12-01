ALTER TABLE vladdrop_spins ADD COLUMN telegram_id TEXT REFERENCES users(telegram_id);
ALTER TABLE vladdrop_spins ADD COLUMN meme_id TEXT;
ALTER TABLE vladdrop_spins ADD COLUMN day TEXT;
CREATE TABLE vladdrop_players (
 telegram_id TEXT PRIMARY KEY REFERENCES users(telegram_id) ON DELETE CASCADE,
 spins INTEGER NOT NULL DEFAULT 0,
 streak INTEGER NOT NULL DEFAULT 0,
 last_day TEXT,
 last_spin_at INTEGER,
 reminders_enabled INTEGER NOT NULL DEFAULT 1 CHECK(reminders_enabled IN (0,1))
);
INSERT INTO vladdrop_players (telegram_id) SELECT telegram_id FROM users;
CREATE TABLE vladdrop_cards (
 telegram_id TEXT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
 meme_id TEXT NOT NULL,
 copies INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(telegram_id,meme_id)
);
CREATE TABLE vladdrop_reminder_deliveries (
 day TEXT NOT NULL,
 telegram_id TEXT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'claimed',
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 PRIMARY KEY(day,telegram_id)
);
CREATE INDEX vladdrop_spins_owner ON vladdrop_spins(telegram_id);
CREATE TRIGGER vladdrop_account_spin AFTER INSERT ON vladdrop_spins
WHEN NEW.telegram_id IS NOT NULL AND NEW.meme_id IS NOT NULL BEGIN
 INSERT INTO vladdrop_players(telegram_id,spins,streak,last_day,last_spin_at)
 VALUES(NEW.telegram_id,1,1,NEW.day,NEW.created_at)
 ON CONFLICT(telegram_id) DO UPDATE SET
  spins=spins+1,
  streak=CASE WHEN last_day=NEW.day THEN streak WHEN last_day=date(NEW.day,'-1 day') THEN streak+1 ELSE 1 END,
  last_day=NEW.day,last_spin_at=NEW.created_at;
 INSERT INTO vladdrop_cards(telegram_id,meme_id,copies) VALUES(NEW.telegram_id,NEW.meme_id,1)
 ON CONFLICT(telegram_id,meme_id) DO UPDATE SET copies=copies+1;
END;
