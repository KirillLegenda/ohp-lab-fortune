"""VladDrop. The spin ID claims all counters and the awarded card in one transaction."""

import json
import re
import secrets
import time
from datetime import UTC, datetime, timedelta
from functools import cache
from zoneinfo import ZoneInfo

from flask import Blueprint, abort, jsonify, request

from .assets import public_dir
from .auth import user_session
from .db import connect
from .http import payload, same_origin

routes = Blueprint("drops", __name__, url_prefix="/api/vladdrop")
SPIN_ID = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", re.IGNORECASE
)


def today():
    return datetime.now(ZoneInfo("Europe/Moscow")).date()


@cache
def catalog():
    data = json.loads((public_dir() / "catalog.json").read_text())
    return ({c["id"]: c for c in data["cases"]}, {m["id"]: m for m in data["memes"]})


def draw(case):
    weights = case["weights"]
    ticket = secrets.randbelow(10000)
    for rarity, percent in weights.items():
        ticket -= round(percent * 100)
        if ticket < 0:
            return secrets.choice(
                [card for card in catalog()[1].values() if card["rarity"] == rarity]
            )
    raise RuntimeError("Invalid case weights")


def spin_input():
    same_origin()
    data = payload(512)
    key, case = data.get("id"), data.get("caseId")
    if (
        not isinstance(key, str)
        or not SPIN_ID.fullmatch(key)
        or not isinstance(case, str)
        or case not in catalog()[0]
    ):
        abort(400, "Некорректная крутка.")
    return key.lower(), case


def profile(db, user_id, day):
    player = (
        db.execute(
            "SELECT * FROM vladdrop_players WHERE telegram_id=%s", (user_id,)
        ).fetchone()
        or {}
    )
    rows = db.execute(
        "SELECT meme_id,copies FROM vladdrop_cards WHERE telegram_id=%s", (user_id,)
    )
    cards = {r["meme_id"]: r["copies"] for r in rows}
    last = player.get("last_day")
    active = last in (str(day), str(day - timedelta(days=1)))
    return {
        "spins": player.get("spins", 0),
        "streak": player.get("streak", 0) if active else 0,
        "spunToday": last == str(day),
        "remindersEnabled": bool(player.get("reminders_enabled", 1)),
        "uniqueCards": len(cards),
        "totalCards": sum(cards.values()),
        "cards": cards,
        "day": str(day),
    }


def member(db):
    user = user_session(db)
    if not user:
        abort(401, "Войди через Telegram.")
    return user["telegram_id"]


@routes.route("/spins", methods=["GET", "POST"])
def spins():
    with connect() as db:
        if request.method == "POST":
            key, case = spin_input()
            inserted = db.execute(
                """INSERT INTO vladdrop_spins(id, case_id) VALUES (%s,%s)
                                     ON CONFLICT DO NOTHING""",
                (key, case),
            ).rowcount
            if inserted:
                db.execute("UPDATE vladdrop_stats SET total=total+1 WHERE id=1")
        stats = db.execute(
            "SELECT total, started_at FROM vladdrop_stats WHERE id=1"
        ).fetchone()
    started = datetime.fromtimestamp(stats["started_at"], UTC)
    return jsonify(
        total=stats["total"], startedAt=started.strftime("%Y-%m-%dT%H:%M:%S.000Z")
    )


def credit_card(db, user_id, meme_id, day):
    db.execute(
        """INSERT INTO vladdrop_players(telegram_id,spins,streak,last_day,last_spin_at)
        VALUES (%s,1,1,%s,%s) ON CONFLICT(telegram_id) DO UPDATE SET
          spins=vladdrop_players.spins+1,
          streak=CASE WHEN vladdrop_players.last_day=excluded.last_day THEN vladdrop_players.streak
                      WHEN vladdrop_players.last_day=%s THEN vladdrop_players.streak+1 ELSE 1 END,
          last_day=excluded.last_day,last_spin_at=excluded.last_spin_at""",
        (user_id, str(day), int(time.time()), str(day - timedelta(days=1))),
    )
    db.execute(
        """INSERT INTO vladdrop_cards(telegram_id,meme_id) VALUES (%s,%s)
                  ON CONFLICT(telegram_id,meme_id) DO UPDATE SET copies=vladdrop_cards.copies+1""",
        (user_id, meme_id),
    )
    db.execute("UPDATE vladdrop_stats SET total=total+1 WHERE id=1")


@routes.post("/open")
def open_case():
    key, case = spin_input()
    cases, memes = catalog()
    with connect() as db:
        user_id = member(db)
        # Serialize this player's draws before computing the Moscow day. An older
        # request must not overwrite tomorrow's streak after a midnight race.
        db.execute(
            "SELECT telegram_id FROM users WHERE telegram_id=%s FOR UPDATE", (user_id,)
        )
        day = today()
        candidate = draw(cases[case])
        inserted = db.execute(
            """INSERT INTO vladdrop_spins(id,case_id,telegram_id,meme_id,day)
            VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
            (key, case, user_id, candidate["id"], str(day)),
        ).rowcount
        if inserted:
            credit_card(db, user_id, candidate["id"], day)
        saved = db.execute(
            "SELECT * FROM vladdrop_spins WHERE id=%s", (key,)
        ).fetchone()
        if saved["telegram_id"] != user_id or saved["case_id"] != case:
            abort(409, "Идентификатор крутки уже использован.")
        total = db.execute("SELECT total FROM vladdrop_stats WHERE id=1").fetchone()[
            "total"
        ]
        return jsonify(
            id=key,
            meme=memes[saved["meme_id"]],
            total=total,
            me=profile(db, user_id, day),
        )


@routes.get("/community")
def community():
    summary = """SELECT u.telegram_username AS username,p.spins,count(c.meme_id) AS cards
                 FROM vladdrop_players p JOIN users u USING(telegram_id)
                 LEFT JOIN vladdrop_cards c USING(telegram_id)
                 WHERE p.spins>0 GROUP BY p.telegram_id,u.telegram_username"""
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        user = user_session(db)
        boards = {}
        for name, order in (
            ("spins", "spins DESC,cards DESC"),
            ("cards", "cards DESC,spins DESC"),
        ):
            boards[name] = db.execute(
                f"{summary} ORDER BY {order}, lower(u.telegram_username),p.telegram_id LIMIT 20"
            ).fetchall()
        return jsonify(
            me=profile(db, user["telegram_id"], today()) if user else None,
            leaderboards=boards,
        )


def preference(db, user_id, enabled):
    db.execute(
        """INSERT INTO vladdrop_players (telegram_id,reminders_enabled)
                  SELECT telegram_id,%s FROM users WHERE telegram_id=%s
                  ON CONFLICT(telegram_id) DO UPDATE SET reminders_enabled=excluded.reminders_enabled""",
        (int(enabled), user_id),
    )


@routes.post("/reminders")
def reminders():
    same_origin()
    with connect() as db:
        user_id = member(db)
        enabled = payload(512).get("enabled")
        if not isinstance(enabled, bool):
            abort(400, "Укажи настройку напоминаний.")
        preference(db, user_id, enabled)
        return jsonify(me=profile(db, user_id, today()))
