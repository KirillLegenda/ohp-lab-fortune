CREATE TABLE users (
    telegram_id text PRIMARY KEY, telegram_username text NOT NULL,
    first_name text NOT NULL, last_name text NOT NULL, birth_date text NOT NULL,
    created_at bigint NOT NULL, updated_at bigint NOT NULL
);
CREATE TABLE auth_challenges (
    token_hash text PRIMARY KEY, browser_hash text UNIQUE NOT NULL, expected_username text NOT NULL,
    first_name text NOT NULL, last_name text NOT NULL, birth_date text NOT NULL,
    created_at bigint NOT NULL, expires_at bigint NOT NULL, telegram_id text, telegram_username text,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied','consumed'))
);
CREATE INDEX ON auth_challenges(expires_at);
CREATE TABLE sessions (
    token_hash text PRIMARY KEY, telegram_id text NOT NULL REFERENCES users ON DELETE CASCADE,
    created_at bigint NOT NULL, expires_at bigint NOT NULL
);
CREATE INDEX ON sessions(expires_at);
CREATE TABLE auth_rate_limits (key_hash text PRIMARY KEY, hits integer NOT NULL, expires_at bigint NOT NULL);
CREATE TABLE media (name text PRIMARY KEY, mime text NOT NULL, digest text NOT NULL, content bytea NOT NULL);
CREATE TABLE vladdrop_stats (id integer PRIMARY KEY CHECK(id=1), total bigint NOT NULL DEFAULT 0,
    started_at bigint NOT NULL DEFAULT extract(epoch FROM now())::bigint);
INSERT INTO vladdrop_stats (id) VALUES (1);
CREATE TABLE vladdrop_spins (
    id text PRIMARY KEY, case_id text NOT NULL, telegram_id text REFERENCES users,
    meme_id text, day text, created_at bigint NOT NULL DEFAULT extract(epoch FROM now())::bigint
);
CREATE TABLE vladdrop_players (
    telegram_id text PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    spins bigint NOT NULL DEFAULT 0, streak integer NOT NULL DEFAULT 0, last_day text,
    last_spin_at bigint, reminders_enabled integer NOT NULL DEFAULT 1 CHECK(reminders_enabled IN (0,1))
);
CREATE TABLE vladdrop_cards (telegram_id text REFERENCES users ON DELETE CASCADE,
    meme_id text, copies bigint NOT NULL DEFAULT 1, PRIMARY KEY(telegram_id,meme_id));
CREATE TABLE vladdrop_reminder_deliveries (day text, telegram_id text REFERENCES users ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'claimed', created_at bigint NOT NULL DEFAULT extract(epoch FROM now())::bigint,
    PRIMARY KEY(day,telegram_id));
