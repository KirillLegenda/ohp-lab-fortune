"""Run against the deployment image and PostgreSQL in a temporary private schema."""

import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from uuid import uuid4


@unittest.skipUnless(
    os.getenv("OHP_TEST_POSTGRES") == "1", "requires a PostgreSQL test schema"
)
class ApplicationTests(unittest.TestCase):
    def setUp(self):
        from psycopg import sql

        from ohp.db import connect, migrate
        from ohp.media import seed
        from ohp.web import create_app

        schema = sql.Identifier("ohp_test_" + uuid4().hex)
        with connect() as db:
            db.execute(sql.SQL("CREATE SCHEMA {}").format(schema))

        def remove_schema():
            with connect() as db:
                db.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema))

        self.addCleanup(remove_schema)
        env = patch.dict(
            os.environ,
            PGOPTIONS=f"-c search_path={schema.as_string()}",
            PUBLIC_ORIGIN="http://localhost",
            TELEGRAM_BOT_TOKEN="offline-fixture",
            TELEGRAM_WEBHOOK_SECRET="a" * 32,
            TELEGRAM_BOT_USERNAME="ohp_test_bot",
        )
        env.start()
        self.addCleanup(env.stop)
        with connect() as db:
            migrate(db)
            seed(db)
        self.app = create_app()
        self.app.testing = True

    def test_ingress_contract(self):
        client = self.app.test_client()
        self.assertEqual(client.get("/ready").status_code, 200)
        page = client.get("/").get_data()
        self.assertIn(b"vladdrop-tab", page)
        self.assertNotIn(b"queues-tab", page)
        self.assertEqual(client.get("/api/queues").status_code, 404)
        image = client.get("/memes/saint.webp")
        self.assertEqual(image.data[:4], b"RIFF")
        self.assertEqual(
            client.get(
                "/memes/saint.webp", headers={"If-None-Match": image.headers["ETag"]}
            ).status_code,
            304,
        )

    def test_verified_login_and_concurrent_retries(self):
        client = self.app.test_client()
        origin = {"Origin": "http://localhost"}
        profile = {
            "firstName": "Анна",
            "lastName": "Иванова",
            "birthDate": "2000-01-01",
            "telegramUsername": "ohp_test",
        }
        started = client.post("/api/auth/start", headers=origin, json=profile)
        self.assertEqual(started.status_code, 200)
        token = started.json["telegramUrl"].split("=")[-1]
        callback = {
            "callback_query": {
                "data": "approve:" + token,
                "id": "1",
                "from": {"id": 10, "username": "ohp_test"},
                "message": {"chat": {"id": 10, "type": "private"}},
            }
        }
        self.assertEqual(
            client.post("/api/telegram/webhook", json=callback).status_code, 403
        )
        with patch("ohp.telegram.call"):
            self.assertEqual(
                client.post(
                    "/api/telegram/webhook",
                    json=callback,
                    headers={"X-Telegram-Bot-Api-Secret-Token": "a" * 32},
                ).status_code,
                200,
            )
        self.assertEqual(
            client.post("/api/auth/complete", headers=origin).status_code, 200
        )
        session = client.get_cookie("ohp_session").value
        spin = {"id": str(uuid4()), "caseId": "first-lab"}
        self.assertEqual(client.post("/api/vladdrop/open", json=spin).status_code, 403)

        def retry(_):
            with self.app.test_client() as visitor:
                visitor.set_cookie("ohp_session", session)
                result = visitor.post("/api/vladdrop/open", headers=origin, json=spin)
                self.assertEqual(result.status_code, 200)
                return result.json

        with ThreadPoolExecutor(max_workers=4) as pool:
            outcomes = list(pool.map(retry, range(8)))
        self.assertEqual(len({r["meme"]["id"] for r in outcomes}), 1)
        self.assertEqual(client.get("/api/vladdrop/spins").json["total"], 1)
        community = client.get("/api/vladdrop/community").json
        self.assertEqual(community["me"]["totalCards"], 1)
        self.assertEqual(community["leaderboards"]["spins"][0]["spins"], 1)

    def test_private_studio_review_and_reference_lifecycle(self):
        from datetime import datetime, timedelta
        from io import BytesIO
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from zoneinfo import ZoneInfo

        from PIL import Image

        from ohp.db import connect
        from ohp.studio.materials import approved_notes
        from ohp.studio.render import render_from_studio
        from ohp.studio.web import create_app

        with patch.dict(os.environ, STUDIO_PASSWORD="fixture-studio-password-not-live"):
            app = create_app()
            app.testing = True
            client = app.test_client()
            self.assertEqual(client.get("/").status_code, 303)
            self.assertEqual(client.get("/photos/1").status_code, 303)
            client.get("/login")
            with client.session_transaction() as state:
                token = state["csrf"]
            self.assertEqual(
                client.post(
                    "/login",
                    data={"csrf": token, "password": os.environ["STUDIO_PASSWORD"]},
                ).status_code,
                303,
            )
            with client.session_transaction() as state:
                token = state["csrf"]

            def post(path, **data):
                result = client.post(path, data=dict(data, csrf=token))
                self.assertEqual(result.status_code, 303)

            self.assertEqual(client.post("/notes").status_code, 403)
            day = datetime.now(ZoneInfo("Europe/Moscow")).date()
            post(
                "/notes",
                day=day.isoformat(),
                source="event",
                transcript=(
                    BytesIO("Влад любит RAII.\nСегодня хакатон.".encode()),
                    "chat.txt",
                ),
                category="auto",
            )
            self.assertEqual(client.get("/").status_code, 200)
            with connect() as db:
                self.assertEqual(approved_notes(db, day), [])
                note = db.execute(
                    "SELECT id FROM studio_notes WHERE category='character' AND source='chat'"
                ).fetchone()
                with db.cursor() as cur:
                    cur.executemany(
                        "INSERT INTO studio_notes(category,body,happened_on,source,approved) VALUES('news',%s,%s,'event',true)",
                        [
                            ("Старая новость", day - timedelta(days=7)),
                            ("Будущее событие", day + timedelta(days=1)),
                        ],
                    )
            post(
                f"/notes/{note['id']}",
                category="character",
                body="Любит RAII.",
                approved="yes",
            )
            with connect() as db:
                self.assertEqual(
                    [r["body"] for r in approved_notes(db, day)], ["Любит RAII."]
                )
            img = BytesIO()
            Image.new("RGB", (10, 10)).save(img, format="PNG")
            img.seek(0)
            post("/photos", photo=(img, "upload.png"), label="Референс")
            with connect() as db:
                photo = db.execute("SELECT id,selected FROM studio_photos").fetchone()
            self.assertFalse(photo["selected"])
            photo_id = photo["id"]
            self.assertEqual(client.get(f"/photos/{photo_id}").mimetype, "image/jpeg")
            self.assertEqual(
                self.app.test_client().get(f"/photos/{photo_id}").status_code, 404
            )
            post(f"/photos/reference/{photo_id}")
            self.assertIn(
                "Используется в мемах",
                client.get("/?tab=photos").get_data(as_text=True),
            )
            snapshots = []

            def capture(prompt, output, reference):
                snapshots.append(
                    (prompt.read_text(encoding="utf-8"), reference.read_bytes())
                )

            with (
                TemporaryDirectory() as folder,
                patch("ohp.studio.render.render_draft", side_effect=capture),
            ):
                scene = Path(folder) / "scene.txt"
                scene.write_text("Защита лабораторной", encoding="utf-8")
                output = Path(folder) / "draft.png"
                render_from_studio(scene, output)
                post(f"/photos/{photo_id}/delete")
                render_from_studio(scene, output)
            self.assertIn("Любит RAII.", snapshots[0][0])
            self.assertNotIn("Сегодня хакатон", snapshots[0][0])
            self.assertTrue(snapshots[0][1].startswith(b"\xff\xd8\xff"))
            self.assertEqual(snapshots[1][1][:4], b"RIFF")
            self.assertEqual(client.get(f"/photos/{photo_id}").status_code, 404)
            with connect() as db:
                self.assertIsNone(
                    db.execute(
                        "SELECT image FROM studio_photos WHERE selected"
                    ).fetchone()
                )


if __name__ == "__main__":
    unittest.main()
