from flask import Flask, abort, jsonify, request, send_from_directory
from psycopg import OperationalError
from werkzeug.exceptions import HTTPException

from . import auth, drops, media, telegram
from .assets import public_dir
from .db import connect
from .http import payload
from .oracle import predict


def create_app():
    app = Flask(__name__, static_folder=None)
    app.config["MAX_CONTENT_LENGTH"] = 32768
    for routes in (auth.routes, drops.routes, telegram.routes, media.routes):
        app.register_blueprint(routes)

    @app.get("/api/health")
    def health():
        return jsonify(ok=True, version="1")

    @app.get("/ready")
    def ready():
        with connect() as db:
            available = db.execute(
                "SELECT 1 FROM media WHERE name='saint.webp'"
            ).fetchone()
        if not available:
            abort(503)
        return jsonify(ok=True)

    @app.post("/api/predict")
    def prediction():
        try:
            return jsonify(predict(payload()))
        except ValueError as exc:
            abort(400, str(exc))

    @app.get("/")
    def index():
        return send_from_directory(public_dir(), "index.html")

    @app.get("/<filename>")
    def asset(filename):
        if filename.startswith(".") or filename.rsplit(".", 1)[-1] not in {
            "js",
            "css",
            "svg",
            "json",
            "html",
        }:
            abort(404)
        return send_from_directory(public_dir(), filename)

    @app.errorhandler(HTTPException)
    def client_error(error):
        response = error.get_response()
        response.data = app.json.dumps({"error": error.description})
        response.content_type = "application/json"
        return response

    @app.errorhandler(OperationalError)
    def database_unavailable(error):
        return jsonify(error="База временно недоступна."), 503

    @app.errorhandler(telegram.TelegramError)
    def telegram_unavailable(error):
        return jsonify(error="Telegram временно недоступен."), 502

    @app.after_request
    def headers(response):
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    return app
