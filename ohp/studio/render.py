from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo

from ..assets import public_dir
from ..db import connect
from ..gemini import GenerationError, render_draft
from .materials import approved_notes, scene_prompt


def render_from_studio(prompt_file: Path, output: Path):
    scene = prompt_file.read_text(encoding="utf-8").strip()
    if not scene or len(scene) > 2400:
        raise GenerationError("Описание сцены должно содержать от 1 до 2400 символов.")
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        day = datetime.now(ZoneInfo("Europe/Moscow")).date()
        notes = approved_notes(db, day)
        photo = db.execute("SELECT image FROM studio_photos WHERE selected").fetchone()
    with TemporaryDirectory() as folder:
        prompt = Path(folder) / "prompt.txt"
        prompt.write_text(scene_prompt(scene, notes), encoding="utf-8")
        reference = public_dir() / "memes/saint.webp"
        if photo:
            reference = Path(folder) / "reference.jpg"
            reference.write_bytes(bytes(photo["image"]))
        render_draft(prompt, output, reference)
