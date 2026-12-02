import hashlib

from flask import Blueprint, Response, abort, request

from .assets import public_dir
from .db import connect

routes = Blueprint("media", __name__)
FORMATS = {".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png"}


def seed(db):
    for image in sorted((public_dir() / "memes").iterdir()):
        if image.is_symlink() or image.suffix not in FORMATS or not image.is_file():
            continue
        data = image.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        db.execute(
            """INSERT INTO media(name,mime,digest,content) VALUES(%s,%s,%s,%s)
                      ON CONFLICT(name) DO UPDATE SET mime=excluded.mime,digest=excluded.digest,content=excluded.content
                      WHERE media.digest<>excluded.digest""",
            (image.name, FORMATS[image.suffix], digest, data),
        )


@routes.get("/memes/<name>")
def image(name):
    with connect() as db:
        row = db.execute(
            "SELECT mime,digest,content FROM media WHERE name=%s", (name,)
        ).fetchone()
    if not row:
        abort(404)
    response = Response(bytes(row["content"]), mimetype=row["mime"])
    response.set_etag(row["digest"])
    response.cache_control.public = True
    response.cache_control.max_age = 3600
    return response.make_conditional(request)
