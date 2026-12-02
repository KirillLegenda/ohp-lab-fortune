"""Offline cutover from a consistent SQLite copy. Import only retained product domains."""

import sqlite3
from contextlib import closing
from pathlib import Path

from psycopg import sql

TABLES = {
    "users": "telegram_id telegram_username first_name last_name birth_date created_at updated_at",
    "vladdrop_stats": "id total started_at",
    "vladdrop_players": "telegram_id spins streak last_day last_spin_at reminders_enabled",
    "vladdrop_cards": "telegram_id meme_id copies",
    "vladdrop_spins": "id case_id created_at telegram_id meme_id day",
    "vladdrop_reminder_deliveries": "day telegram_id status created_at",
}


def import_snapshot(db, path):
    with closing(
        sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)
    ) as source:
        source.execute("BEGIN")
        db.execute(
            "LOCK TABLE users,vladdrop_stats,vladdrop_players,vladdrop_cards,vladdrop_spins,"
            "vladdrop_reminder_deliveries,auth_challenges,sessions IN ACCESS EXCLUSIVE MODE"
        )
        for table in (*TABLES, "auth_challenges", "sessions"):
            if table == "vladdrop_stats":
                continue
            if db.execute(
                sql.SQL("SELECT 1 FROM {} LIMIT 1").format(sql.Identifier(table))
            ).fetchone():
                raise ValueError("Target must be a fresh, offline installation")
        if (
            source.execute("SELECT count(*) FROM vladdrop_stats WHERE id=1").fetchone()[
                0
            ]
            != 1
        ):
            raise ValueError("Snapshot is missing the global counter")
        db.execute("DELETE FROM vladdrop_stats")
        with db.cursor() as cursor:
            for table, fields in TABLES.items():
                columns = fields.split()
                statement = sql.SQL("COPY {} ({}) FROM STDIN").format(
                    sql.Identifier(table),
                    sql.SQL(",").join(map(sql.Identifier, columns)),
                )
                with cursor.copy(statement) as stream:
                    for row in source.execute(
                        f"SELECT {','.join(columns)} FROM {table}"
                    ):
                        stream.write_row(row)
                count = db.execute(
                    sql.SQL("SELECT count(*) AS n FROM {}").format(
                        sql.Identifier(table)
                    )
                ).fetchone()["n"]
                if (
                    count
                    != source.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                ):
                    raise ValueError(f"Row count mismatch in {table}")
