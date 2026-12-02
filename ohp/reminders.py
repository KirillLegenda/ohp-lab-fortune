"""One scheduled job. The durable daily claim precedes the external side effect."""

import os

from .db import connect
from .drops import preference, today
from .telegram import TelegramError, call


def run():
    if os.getenv("VLADDROP_REMINDERS_ENABLED") != "true":
        return
    url = os.environ["PUBLIC_ORIGIN"].rstrip("/") + "/#vladdrop"
    if not url.startswith("https://") or not os.getenv("TELEGRAM_BOT_TOKEN"):
        raise RuntimeError(
            "Enable reminders only with a public HTTPS origin and bot token"
        )
    day = str(today())
    with connect() as db:
        users = db.execute(
            """SELECT u.telegram_id FROM users u LEFT JOIN vladdrop_players p USING(telegram_id)
                              WHERE coalesce(p.reminders_enabled,1)=1 AND p.last_day IS DISTINCT FROM %s""",
            (day,),
        ).fetchall()
    failures = 0
    for user in users:
        uid = user["telegram_id"]
        with connect() as db:
            claimed = db.execute(
                """INSERT INTO vladdrop_reminder_deliveries(day,telegram_id) VALUES(%s,%s)
                                    ON CONFLICT DO NOTHING""",
                (day, uid),
            ).rowcount
            if not claimed:
                continue
            player = (
                db.execute(
                    "SELECT * FROM vladdrop_players WHERE telegram_id=%s", (uid,)
                ).fetchone()
                or {}
            )
            skip = (
                not player.get("reminders_enabled", 1) or player.get("last_day") == day
            )
        status = "skipped"
        blocked = False
        if not skip:
            try:
                call(
                    "sendMessage",
                    chat_id=uid,
                    text="🔥 VladDrop: сегодня ты ещё не открывал кейс. Отключить: /stop",
                    reply_markup={
                        "inline_keyboard": [
                            [{"text": "Открыть VladDrop", "url": url}],
                            [
                                {
                                    "text": "Отключить",
                                    "callback_data": "vladdrop:reminders:off",
                                }
                            ],
                        ]
                    },
                )
                status = "sent"
            except TelegramError as exc:
                status = "failed"
                blocked = exc.code == 403
                failures += 1
        with connect() as db:
            db.execute(
                "UPDATE vladdrop_reminder_deliveries SET status=%s WHERE day=%s AND telegram_id=%s",
                (status, day, uid),
            )
            if blocked:
                preference(db, uid, False)
    if failures:
        raise RuntimeError(f"Unconfirmed reminder deliveries: {failures}")
