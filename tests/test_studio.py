import unittest
from datetime import date
from io import BytesIO

from PIL import Image

from ohp.studio.materials import parse_notes, scene_prompt, suggest
from ohp.studio.photos import prepare_photo


class StudioTests(unittest.TestCase):
    def test_chat_is_split_into_separately_reviewable_suggestions(self):
        rows = parse_notes(
            "chat",
            "Влад Сергей обычно спрашивает про RAII.\nСегодня в ИТМО хакатон.\nПривет!",
            date.today(),
        )
        self.assertEqual([r[1] for r in rows], ["character", "news", "other"])
        self.assertEqual(
            parse_notes("event", "Влад любит C++", date.today(), "other")[0][1], "other"
        )
        self.assertEqual(suggest("Владимир любит Python."), "other")
        self.assertEqual(suggest("Сергей: Я часто пишу Владу."), "other")
        self.assertEqual(suggest("Сегодня Влад пришёл, а я всегда опаздываю."), "news")

    def test_context_labels_and_prompt_budget(self):
        notes = [
            {"category": "character", "body": "Любит приводить примеры."},
            {"category": "news", "body": "Вышел компилятор."},
            {"category": "other", "body": "личный разговор"},
        ]
        prompt = scene_prompt("Лабораторная", notes)
        self.assertIn("Святого Плюссера", prompt)
        self.assertIn("Черты персонажа:\n• Любит", prompt)
        self.assertIn("Инфоповоды:\n• Вышел", prompt)
        self.assertNotIn("личный разговор", prompt)
        for group in ("news", "character"):
            notes.extend([{"category": group, "body": '"' * 1600}] * 10)
        self.assertLessEqual(len(scene_prompt("X" * 2400, notes)), 8000)

    def test_editorial_photo_is_reencoded_without_metadata(self):
        source = BytesIO()
        img = Image.new("RGB", (1620, 40))
        exif = Image.Exif()
        exif[315] = "private author"
        img.save(source, format="JPEG", exif=exif)
        source.seek(0)
        clean = prepare_photo(source)
        with Image.open(BytesIO(clean)) as result:
            self.assertEqual((result.format, result.width), ("JPEG", 1600))
            self.assertFalse(result.getexif())
        with self.assertRaises(ValueError):
            prepare_photo(BytesIO(b"<svg></svg>"))
