"""Private Telegram webhook and outbound Bot API. Credentials never enter logs."""

import hmac
import json
import os
import re
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from flask import Blueprint, abort, jsonify, request

from .auth import hashed, require_config
from .db import connect
from .drops import preference
from .http import payload

routes = Blueprint("telegram", __name__)


class TelegramError(Exception):
    def __init__(self, code=0):
        self.code = code
        super().__init__("Telegram temporarily unavailable")


def call(method, **params):
    url = f"https://api.telegram.org/bot{os.environ['TELEGRAM_BOT_TOKEN']}/{method}"
    req = Request(
        url,
        data=json.dumps(params).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urlopen(req, timeout=8) as response:
            result = json.load(response)
    except HTTPError as exc:
        raise TelegramError(exc.code) from None
    except (URLError, TimeoutError, ValueError, OSError):
        raise TelegramError() from None
    if not result.get("ok"):
        raise TelegramError(result.get("error_code", 0))


def reply(chat, callback, text, **kwargs):
    if callback:
        try:
            call(
                "answerCallbackQuery",
                callback_query_id=callback["id"],
                text=text,
                show_alert=True,
            )
        except TelegramError:
            pass  # Telegram may retry a callback after its acknowledgement has expired.
    else:
        call("sendMessage", chat_id=chat, text=text, **kwargs)


@routes.post("/api/telegram/webhook")
def webhook():
    require_config()
    supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "").encode()
    if not hmac.compare_digest(
        supplied, os.environ["TELEGRAM_WEBHOOK_SECRET"].encode()
    ):
        abort(403, "Неверная подпись Telegram.")
    update = payload(32768)
    query = update.get("callback_query") or {}
    message = query.get("message") or update.get("message") or {}
    sender = (query or message).get("from") or {}
    chat = message.get("chat") or {}
    uid = sender.get("id")
    if (
        type(uid) is not int
        or uid <= 0
        or sender.get("is_bot")
        or chat.get("type") != "private"
        or chat.get("id") != uid
    ):
        return jsonify(ok=True)
    text = (message.get("text") or "").strip()
    action = query.get("data") or ""
    command = re.fullmatch(r"/(stop|reminders_on)(?:@\w+)?", text)
    if action == "vladdrop:reminders:off" or (not query and command):
        enabled = not query and command[1] == "reminders_on"
        with connect() as db:
            preference(db, str(uid), bool(enabled))
        reply(
            uid,
            query,
            "Напоминания включены."
            if enabled
            else "Напоминания отключены. Включить снова: /reminders_on",
        )
        return jsonify(ok=True)
    start = (
        re.fullmatch(r"/start(?:@\w+)?(?:\s+([a-f0-9]{48}))?", text)
        if not query
        else None
    )
    decision = re.fullmatch(r"(approve|deny):([a-f0-9]{48})", action)
    if not start and not decision:
        return jsonify(ok=True)
    token = decision[2] if decision else start[1]
    if not token:
        reply(uid, query, "Начни вход на сайте и открой ссылку для подтверждения.")
        return jsonify(ok=True)
    username = sender.get("username") or ""
    markup = {}
    with connect() as db:
        row = db.execute(
            """SELECT * FROM auth_challenges WHERE token_hash=%s AND status='pending'
                            AND expires_at>%s FOR UPDATE""",
            (hashed(token), int(time.time())),
        ).fetchone()
        if not row:
            answer = "Запрос уже обработан или истёк."
        elif username.lower() != row["expected_username"]:
            answer = "Этот запрос создан для другого Telegram-ника."
        elif decision:
            approved = decision[1] == "approve"
            db.execute(
                "UPDATE auth_challenges SET status=%s,telegram_id=%s,telegram_username=%s WHERE token_hash=%s",
                (
                    "approved" if approved else "denied",
                    str(uid),
                    username,
                    row["token_hash"],
                ),
            )
            answer = (
                "Вход подтверждён. Вернись в тот же браузер."
                if approved
                else "Вход отклонён."
            )
        else:
            answer = (
                f"Подтверди вход для {row['first_name']} {row['last_name']}, {row['birth_date']}, @{username}. "
                "Подтверждай, только если сам начал вход в этом браузере."
            )
            markup = {
                "reply_markup": {
                    "inline_keyboard": [
                        [
                            {"text": "Да, это я", "callback_data": f"approve:{token}"},
                            {"text": "Отклонить", "callback_data": f"deny:{token}"},
                        ]
                    ]
                }
            }
    reply(uid, query, answer, **markup)
    return jsonify(ok=True)
