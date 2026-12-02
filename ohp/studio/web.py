"""Single-owner editorial site. Accessed via loopback port-forward or HTTPS."""

import hmac
import os
import secrets
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from flask import (
    Flask,
    Response,
    abort,
    redirect,
    render_template,
    request,
    send_file,
    session,
    url_for,
)
from psycopg import OperationalError
from werkzeug.exceptions import BadRequest, Forbidden, RequestEntityTooLarge

from ..assets import public_dir
from ..db import connect
from .materials import LABELS, parse_notes
from .photos import prepare_photo


def create_app():
    app = Flask(__name__)
    password = os.environ.get("STUDIO_PASSWORD", "")
    if len(password) < 24:
        raise RuntimeError("Укажи STUDIO_PASSWORD длиной не менее 24 символов.")
    app.secret_key = hmac.digest(password.encode(), b"ohp-editor-session-v1", "sha256")
    app.config.update(
        MAX_CONTENT_LENGTH=6 * 1024 * 1024,
        SESSION_COOKIE_NAME="ohp_editor",
        SESSION_COOKIE_SAMESITE="Strict",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SECURE=os.getenv("STUDIO_HTTPS") == "true",
        PERMANENT_SESSION_LIFETIME=timedelta(hours=8),
        SESSION_REFRESH_EACH_REQUEST=False,
    )

    @app.before_request
    def guard():
        if request.endpoint == "static":
            return None
        if not session.get("editor") and request.endpoint != "login":
            return redirect(url_for("login"), 303)
        if request.method == "POST":
            expected = session.get("csrf", "")
            if not expected or not hmac.compare_digest(
                expected.encode(), request.form.get("csrf", "").encode()
            ):
                abort(403, "Форма устарела. Обнови страницу.")

    @app.after_request
    def headers(response):
        response.headers.update(
            {
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Referrer-Policy": "no-referrer",
                "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; base-uri 'none'",
            }
        )
        return response

    @app.context_processor
    def forms():
        return {
            "csrf": session.setdefault("csrf", secrets.token_urlsafe(32)),
            "labels": LABELS,
        }

    @app.errorhandler(BadRequest)
    @app.errorhandler(Forbidden)
    def rejected(error):
        return render_template("error.html", message=error.description), error.code

    @app.errorhandler(RequestEntityTooLarge)
    def too_large(error):
        return render_template(
            "error.html", message="Слишком большой файл. Лимит фото — 5 МиБ."
        ), 413

    @app.errorhandler(OperationalError)
    def unavailable(error):
        return render_template(
            "error.html",
            message="Нет связи с базой материалов. Попробуй ещё раз позже.",
        ), 503

    @app.route("/login", methods=["GET", "POST"])
    def login():
        if request.method == "POST":
            if not hmac.compare_digest(
                password.encode(), request.form.get("password", "").encode()
            ):
                return render_template("login.html", error="Неверный пароль."), 403
            session.clear()
            session.update(editor=True, csrf=secrets.token_urlsafe(32))
            session.permanent = True
            return redirect(url_for("index"), 303)
        return render_template("login.html")

    @app.post("/logout")
    def logout():
        session.clear()
        return redirect(url_for("login"), 303)

    @app.get("/")
    def index():
        tab = request.args.get("tab", "notes")
        category = request.args.get("category", "all")
        if category not in ("all", *LABELS) or tab not in ("notes", "photos"):
            abort(404)
        page = request.args.get("page", 1, type=int)
        if not 1 <= page <= 1_000_000:
            abort(404)
        with connect() as db:
            if tab == "photos":
                rows = db.execute(
                    "SELECT id,label,selected FROM studio_photos ORDER BY id DESC LIMIT 25 OFFSET %s",
                    ((page - 1) * 24,),
                ).fetchall()
            else:
                rows = db.execute(
                    """SELECT * FROM studio_notes WHERE (%s='all' OR category=%s)
                                   ORDER BY id DESC LIMIT 25 OFFSET %s""",
                    (category, category, (page - 1) * 24),
                ).fetchall()
        return render_template(
            "index.html",
            tab=tab,
            category=category,
            rows=rows[:24],
            more=len(rows) > 24,
            page=page,
            today=datetime.now(ZoneInfo("Europe/Moscow")).date(),
        )

    @app.get("/saint.webp")
    def saint():
        return send_file(public_dir() / "memes/saint.webp", mimetype="image/webp")

    @app.post("/notes")
    def add_notes():
        try:
            day = date.fromisoformat(request.form.get("day", ""))
            source = request.form.get("source", "")
            body = request.form.get("body", "")
            transcript = request.files.get("transcript")
            if transcript:
                if body.strip():
                    raise ValueError(
                        "Добавь переписку одним способом: текстом или файлом."
                    )
                raw = transcript.stream.read(320_004)
                if len(raw) >= 320_004:
                    raise ValueError("В одном файле может быть до 80 000 символов.")
                try:
                    body = raw.decode("utf-8-sig")
                except UnicodeDecodeError as exc:
                    raise ValueError(
                        "Сохрани переписку в TXT с кодировкой UTF-8."
                    ) from exc
                source = "chat"
            values = parse_notes(
                source,
                body,
                day,
                request.form.get("category", "auto"),
            )
        except ValueError as exc:
            abort(400, str(exc))
        with connect() as db, db.cursor() as cur:
            cur.executemany(
                "INSERT INTO studio_notes(source,category,body,happened_on) VALUES(%s,%s,%s,%s)",
                values,
            )
        return redirect(url_for("index"), 303)

    @app.post("/notes/<int:note_id>")
    def review(note_id):
        category = request.form.get("category")
        body = request.form.get("body", "").strip()
        if category not in LABELS or not 1 <= len(body) <= 1600 or "\x00" in body:
            abort(400, "Проверь категорию и текст.")
        with connect() as db:
            result = db.execute(
                "UPDATE studio_notes SET category=%s,body=%s,approved=%s WHERE id=%s",
                (
                    category,
                    body,
                    category != "other" and request.form.get("approved") == "yes",
                    note_id,
                ),
            )
            if not result.rowcount:
                abort(404)
        return redirect(url_for("index"), 303)

    @app.post("/notes/<int:note_id>/delete")
    def remove_note(note_id):
        with connect() as db:
            db.execute("DELETE FROM studio_notes WHERE id=%s", (note_id,))
        return redirect(url_for("index"), 303)

    @app.post("/photos")
    def add_photo():
        upload = request.files.get("photo")
        if not upload:
            abort(400, "Выбери фото.")
        label = (
            request.form.get("label", "").strip()
            or Path(upload.filename or "Фото").stem[:80]
            or "Фото"
        )
        if len(label) > 80 or "\x00" in label:
            abort(400, "Название должно быть до 80 символов.")
        try:
            data = prepare_photo(upload.stream)
        except ValueError as exc:
            abort(400, str(exc))
        with connect() as db:
            db.execute(
                "INSERT INTO studio_photos(label,image) VALUES(%s,%s)", (label, data)
            )
        return redirect(url_for("index", tab="photos"), 303)

    @app.get("/photos/<int:photo_id>")
    def photo(photo_id):
        with connect() as db:
            row = db.execute(
                "SELECT image FROM studio_photos WHERE id=%s", (photo_id,)
            ).fetchone()
        if not row:
            abort(404)
        return Response(bytes(row["image"]), mimetype="image/jpeg")

    @app.post("/photos/reference/<int:photo_id>")
    def select_reference(photo_id):
        with connect() as db:
            db.execute("LOCK TABLE studio_photos IN SHARE ROW EXCLUSIVE MODE")
            db.execute("UPDATE studio_photos SET selected=false WHERE selected")
            if (
                photo_id
                and not db.execute(
                    "UPDATE studio_photos SET selected=true WHERE id=%s", (photo_id,)
                ).rowcount
            ):
                abort(404)
        return redirect(url_for("index", tab="photos"), 303)

    @app.post("/photos/<int:photo_id>/delete")
    def remove_photo(photo_id):
        with connect() as db:
            db.execute("DELETE FROM studio_photos WHERE id=%s", (photo_id,))
        return redirect(url_for("index", tab="photos"), 303)

    return app
