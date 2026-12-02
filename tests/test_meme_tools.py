import base64
import json
import os
import unittest
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PIL import Image

from ohp import gemini, news

ONE_PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYZkAAAAASUVORK5CYII="


class GeminiTests(unittest.TestCase):
    @patch("ohp.gemini.HTTPSConnection")
    def test_local_preview_is_default_even_when_a_key_is_present(self, connection):
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "fixture"}, clear=True),
            TemporaryDirectory() as folder,
        ):
            root = Path(folder)
            prompt = root / "scene.txt"
            prompt.write_text("Текст сцены остаётся локальным.", encoding="utf-8")
            ref = root / "ref.png"
            Image.new("RGB", (32, 32), "red").save(ref)
            output = root / "draft.png"
            gemini.render_draft(prompt, output, ref)
            original = output.read_bytes()
            with Image.open(BytesIO(original)) as preview:
                self.assertEqual((preview.format, preview.size), ("PNG", (1024, 1024)))
                self.assertGreater(preview.getpixel((512, 460))[0], 240)
            with self.assertRaises(gemini.GenerationError):
                gemini.render_draft(prompt, output, ref)
            self.assertEqual(output.read_bytes(), original)
            os.environ["OHP_IMAGE_PROVIDER"] = "typo"
            with self.assertRaisesRegex(gemini.GenerationError, "OHP_IMAGE_PROVIDER"):
                gemini.render_draft(prompt, root / "invalid.png", ref)
            self.assertFalse((root / "invalid.png").exists())
        connection.assert_not_called()

    @patch.dict(
        os.environ,
        OHP_IMAGE_PROVIDER="gemini",
        GEMINI_API_KEY="fixture",
        GEMINI_IMAGE_MODEL=gemini.DEFAULT_MODEL,
    )
    @patch("ohp.gemini.HTTPSConnection")
    def test_reference_to_draft_and_no_second_charge(self, connection):
        output_image = {"type": "image", "mime_type": "image/png", "data": ONE_PIXEL}
        reply = {
            "status": "completed",
            "steps": [
                {"type": "thought", "content": []},
                {"type": "model_output", "content": [output_image]},
            ],
        }
        client = connection.return_value
        response = client.getresponse.return_value
        response.status = 200
        response.read.return_value = json.dumps(reply).encode()
        with TemporaryDirectory() as folder:
            root = Path(folder)
            prompt, ref, target = (
                root / "scene.txt",
                root / "ref.png",
                root / "draft.png",
            )
            prompt.write_text("Влад Сергей принимает лабораторную у робота.")
            ref.write_bytes(base64.b64decode(ONE_PIXEL))
            gemini.render_draft(prompt, target, ref)
            self.assertEqual(target.read_bytes(), ref.read_bytes())
            with self.assertRaises(gemini.GenerationError):
                gemini.render_draft(prompt, target, ref)
            client.request.assert_called_once()
            args, kwargs = client.request.call_args
            self.assertEqual(args, ("POST", "/v1beta/interactions"))
            self.assertEqual(kwargs["headers"]["x-goog-api-key"], "fixture")
            body = json.loads(kwargs["body"])
            self.assertEqual(body["input"][1], output_image)
            self.assertEqual(body["response_format"]["image_size"], "1K")

    @patch("ohp.gemini.generate", side_effect=gemini.GenerationError("Отказ API"))
    def test_failed_call_does_not_publish_partial_file(self, generate):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            prompt = root / "prompt.txt"
            prompt.write_text("Сцена")
            with self.assertRaises(gemini.GenerationError):
                gemini.render_draft(prompt, root / "out.png", None)
            self.assertEqual(list(root.iterdir()), [prompt])
            generate.assert_called_once()

    def test_incomplete_or_corrupt_reply(self):
        for state, data in [
            ("failed", ONE_PIXEL),
            ("completed", "!"),
            ("completed", "YWJj"),
        ]:
            with self.assertRaises(gemini.GenerationError):
                gemini.output_png(
                    {
                        "status": state,
                        "steps": [
                            {
                                "type": "model_output",
                                "content": [
                                    {
                                        "type": "image",
                                        "mime_type": "image/png",
                                        "data": data,
                                    }
                                ],
                            }
                        ],
                    }
                )


class NewsTests(unittest.TestCase):
    now = datetime(2026, 12, 1, 6, tzinfo=UTC)

    def test_window_duplicate_and_attribution(self):
        def item(day, link, title):
            return f"<item><title>{title}</title><pubDate>{day}</pubDate><link>{link}</link><description>&lt;b&gt;New&lt;/b&gt; release</description></item>"

        body = (
            "<rss><channel>"
            + item(
                "Mon, 30 Nov 2026 05:00:00 GMT",
                "https://example.test/1?utm_medium=rss",
                "Release",
            )
            + item(
                "Mon, 30 Nov 2026 06:00:00 GMT",
                "https://example.test/1",
                "Release again",
            )
            + item(
                "Tue, 01 Dec 2026 05:00:00 GMT", "https://example.test/2", "Tomorrow"
            )
            + "</channel></rss>"
        ).encode()
        result = news.daily_digest(now=self.now, fetch=lambda url: body)
        self.assertEqual(result["edition"], "2026-12-01")
        self.assertEqual(len(result["stories"]), 1)
        story = result["stories"][0]
        self.assertEqual(
            (story["url"], story["source"], story["excerpt"]),
            ("https://example.test/1", "C++ Team Blog", "New release"),
        )
        self.assertEqual(result["unavailable_sources"], [])

    def test_early_run_partial_outage_and_empty_day(self):
        def fetch(url):
            if url == news.FEEDS["GitHub Changelog"]:
                raise TimeoutError
            return b"<rss><channel/></rss>"

        result = news.daily_digest(now=self.now.replace(hour=4), fetch=fetch)
        self.assertEqual(result["edition"], "2026-11-30")
        self.assertEqual(result["stories"], [])
        self.assertEqual(result["unavailable_sources"], ["GitHub Changelog"])
        with self.assertRaises(RuntimeError):
            news.daily_digest(now=self.now, fetch=lambda url: b"invalid feed")
