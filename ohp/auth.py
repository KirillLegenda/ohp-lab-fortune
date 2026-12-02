"""Browser login binds a Telegram decision to a separate, HttpOnly browser token."""

import hashlib
import os
import re
import secrets
import time
from datetime import UTC, datetime

from flask import Blueprint, abort, jsonify, request

from .db import connect
from .http import origin, payload, same_origin
from .oracle import iso_date, person_name

routes = Blueprint("auth", __name__, url_prefix="/api/auth")
CHALLENGE_SECONDS = 600
SESSION_SECONDS = 30 * 86400


def configured():
    return bool(
        os.getenv("TELEGRAM_BOT_TOKEN")
        and re.fullmatch(
            r"[a-zA-Z0-9_-]{32,256}", os.getenv("TELEGRAM_WEBHOOK_SECRET", "")
        )
        and re.fullmatch(r"[a-zA-Z0-9_]{5,32}", os.getenv("TELEGRAM_BOT_USERNAME", ""))
    )


def require_config():
    if not configured():
        abort(503, "Вход через Telegram пока не подключён.")


def hashed(value):
    return hashlib.sha256(value.encode()).hexdigest()


def cookie_name(kind):
    prefix = "__Host-" if origin().startswith("https://") else ""
    return f"{prefix}ohp_{kind}"


def browser_hash(kind):
    return hashed(request.cookies.get(cookie_name(kind), ""))


def set_token(response, kind, token, lifetime):
    response.set_cookie(
        cookie_name(kind),
        token,
        max_age=lifetime,
        path="/",
        httponly=True,
        secure=origin().startswith("https://"),
        samesite="Lax",
    )
    return response


def user_session(db):
    if not request.cookies.get(cookie_name("session")):
        return None
    return db.execute(
        """SELECT u.* FROM sessions s JOIN users u USING (telegram_id)
                         WHERE token_hash=%s AND expires_at>%s""",
        (browser_hash("session"), int(time.time())),
    ).fetchone()


def user_view(user):
    return {
        "firstName": user["first_name"],
        "lastName": user["last_name"],
        "birthDate": user["birth_date"],
        "telegramUsername": user["telegram_username"],
    }


def challenge(db):
    return db.execute(
        "SELECT * FROM auth_challenges WHERE browser_hash=%s AND expires_at>%s",
        (browser_hash("auth"), int(time.time())),
    ).fetchone()


@routes.before_request
def guard():
    if request.method == "POST":
        same_origin()
    if request.endpoint != "auth.session":
        require_config()


@routes.get("/session")
def session():
    with connect() as db:
        user = user_session(db)
        attempt = challenge(db) if configured() and not user else None
    pending = None
    if attempt and attempt["status"] in ("pending", "approved"):
        pending = {"expiresAt": attempt["expires_at"] * 1000}
    return jsonify(
        enabled=configured(), user=user_view(user) if user else None, pending=pending
    )


@routes.get("/status")
def status():
    with connect() as db:
        attempt = challenge(db)
    return jsonify(status=attempt["status"] if attempt else "expired")


@routes.post("/start")
def start():
    data = payload()
    try:
        first = person_name(data.get("firstName"), "Имя")
        last = person_name(data.get("lastName"), "Фамилия")
        birth = iso_date(data.get("birthDate"), 1900)
    except ValueError as exc:
        abort(400, str(exc))
    if birth > datetime.now(UTC).date():
        abort(400, "Дата рождения ещё не наступила.")
    username = data.get("telegramUsername")
    username = (
        username.strip().removeprefix("@").lower() if isinstance(username, str) else ""
    )
    if not re.fullmatch(r"[a-z][a-z0-9_]{3,31}", username):
        abort(400, "Проверь Telegram-ник.")
    now = int(time.time())
    expires = now + CHALLENGE_SECONDS
    # Ingress overwrites X-Real-IP. Trust it only on an ingress-only deployment.
    ip = request.remote_addr or ""
    if os.getenv("TRUST_INGRESS_IP") == "true":
        ip = request.headers.get("X-Real-IP", ip)
    key = hashed(f"{os.environ['TELEGRAM_WEBHOOK_SECRET']}:auth:{ip}")
    link, browser = secrets.token_hex(24), secrets.token_hex(24)
    with connect() as db:
        db.execute("DELETE FROM auth_rate_limits WHERE expires_at<=%s", (now,))
        bucket = db.execute(
            """INSERT INTO auth_rate_limits VALUES (%s,1,%s)
            ON CONFLICT(key_hash) DO UPDATE SET hits=auth_rate_limits.hits+1 RETURNING hits""",
            (key, expires),
        ).fetchone()
        if bucket["hits"] > 30:
            abort(429, "Слишком много попыток. Попробуй через 10 минут.")
        prior = challenge(db)
        if prior and prior["created_at"] > now - 10:
            abort(429, "Подожди 10 секунд перед повторным запросом.")
        db.execute(
            "DELETE FROM auth_challenges WHERE expires_at<=%s OR browser_hash=%s",
            (now, browser_hash("auth")),
        )
        db.execute("DELETE FROM sessions WHERE expires_at<=%s", (now,))
        db.execute(
            """INSERT INTO auth_challenges (token_hash,browser_hash,expected_username,first_name,last_name,
                      birth_date,created_at,expires_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
            (
                hashed(link),
                hashed(browser),
                username,
                first,
                last,
                str(birth),
                now,
                expires,
            ),
        )
    response = jsonify(
        status="pending",
        expiresAt=expires * 1000,
        telegramUrl=f"https://t.me/{os.environ['TELEGRAM_BOT_USERNAME']}?start={link}",
    )
    return set_token(response, "auth", browser, CHALLENGE_SECONDS)


@routes.post("/complete")
def complete():
    token = secrets.token_hex(24)
    now = int(time.time())
    with connect() as db:
        row = db.execute(
            "SELECT * FROM auth_challenges WHERE browser_hash=%s FOR UPDATE",
            (browser_hash("auth"),),
        ).fetchone()
        if not row or row["expires_at"] <= now:
            abort(410, "Запрос входа истёк.")
        if row["status"] != "approved":
            abort(409, "Нужно подтверждение Telegram.")
        db.execute(
            """INSERT INTO users VALUES (%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT(telegram_id) DO UPDATE SET telegram_username=excluded.telegram_username,
            first_name=excluded.first_name,last_name=excluded.last_name,birth_date=excluded.birth_date,
            updated_at=excluded.updated_at""",
            (
                row["telegram_id"],
                row["telegram_username"],
                row["first_name"],
                row["last_name"],
                row["birth_date"],
                now,
                now,
            ),
        )
        db.execute(
            "DELETE FROM sessions WHERE token_hash=%s", (browser_hash("session"),)
        )
        db.execute(
            "INSERT INTO sessions VALUES (%s,%s,%s,%s)",
            (hashed(token), row["telegram_id"], now, now + SESSION_SECONDS),
        )
        db.execute(
            """UPDATE auth_challenges SET status='consumed', first_name='',last_name='',birth_date='',
                      expected_username='' WHERE browser_hash=%s""",
            (row["browser_hash"],),
        )
    response = set_token(
        jsonify(user=user_view(row)), "session", token, SESSION_SECONDS
    )
    return set_token(response, "auth", "", 0)


@routes.post("/cancel")
def cancel():
    with connect() as db:
        db.execute(
            "DELETE FROM auth_challenges WHERE browser_hash=%s", (browser_hash("auth"),)
        )
    return set_token(jsonify(ok=True), "auth", "", 0)


@routes.post("/logout")
def logout():
    with connect() as db:
        db.execute(
            "DELETE FROM sessions WHERE token_hash=%s", (browser_hash("session"),)
        )
    return set_token(jsonify(ok=True), "session", "", 0)
