import os

from flask import abort, request


def origin():
    return os.environ.get("PUBLIC_ORIGIN", request.host_url).rstrip("/")


def same_origin():
    if (
        request.headers.get("Origin") != origin()
        or request.headers.get("Sec-Fetch-Site") == "cross-site"
    ):
        abort(403, "Запрос должен быть отправлен с этого сайта.")


def payload(limit=4096):
    if request.mimetype != "application/json":
        abort(415, "Ожидается JSON.")
    if len(request.get_data()) > limit:
        abort(413, "Слишком большой запрос.")
    data = request.get_json()
    if not isinstance(data, dict):
        abort(400, "Ожидается объект JSON.")
    return data
