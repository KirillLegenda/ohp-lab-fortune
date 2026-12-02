"""Each operation owns one transaction. PostgreSQL is shared by all WSGI workers."""

import os
from pathlib import Path

import psycopg
from psycopg.rows import dict_row


def connect():
    # libpq also supports PGHOST / PGUSER / PGPASSWORD supplied by Kubernetes.
    return psycopg.connect(
        os.getenv("DATABASE_URL", ""), connect_timeout=4, row_factory=dict_row
    )


def migrate(db):
    db.execute("SELECT pg_advisory_xact_lock(681105)")
    db.execute("CREATE TABLE IF NOT EXISTS schema_versions (name text PRIMARY KEY)")
    for file in sorted(Path(__file__).with_name("schema").glob("*.sql")):
        if not db.execute(
            "SELECT 1 FROM schema_versions WHERE name=%s", (file.name,)
        ).fetchone():
            db.execute(file.read_text())
            db.execute("INSERT INTO schema_versions VALUES (%s)", (file.name,))
