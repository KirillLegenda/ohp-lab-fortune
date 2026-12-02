"""Render a local PNG preview or explicitly enable the Gemini Interactions API."""

import base64
import binascii
import json
import os
from http.client import HTTPException, HTTPSConnection
from pathlib import Path
from tempfile import NamedTemporaryFile

DEFAULT_MODEL = "gemini-nano-banana-2.1"
PNG = b"\x89PNG\r\n\x1a\n"
MAX_REFERENCE = 5 * 1024 * 1024
MAX_REPLY = 24 * 1024 * 1024


class GenerationError(Exception):
    """A safe message for the operator. Provider payloads may contain private data."""


def image_type(data):
    if data.startswith(PNG):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    raise GenerationError("Референс должен быть PNG, JPEG или WebP.")


def request_body(prompt, reference=None):
    parts = [{"type": "text", "text": prompt.strip()}]
    if reference is not None:
        with reference.open("rb") as stream:
            data = stream.read(MAX_REFERENCE + 1)
        if len(data) > MAX_REFERENCE:
            raise GenerationError("Референс больше 5 МиБ.")
        parts.append(
            {
                "type": "image",
                "mime_type": image_type(data),
                "data": base64.b64encode(data).decode("ascii"),
            }
        )
    return {
        "model": os.getenv("GEMINI_IMAGE_MODEL") or DEFAULT_MODEL,
        "input": parts,
        "store": False,
        "response_format": {
            "type": "image",
            "mime_type": "image/png",
            "aspect_ratio": "1:1",
            "image_size": "1K",
        },
    }


def output_png(reply):
    if isinstance(reply, dict) and reply.get("status") == "completed":
        for step in reply.get("steps") or []:
            if not isinstance(step, dict) or step.get("type") != "model_output":
                continue
            for part in step.get("content") or []:
                if (
                    not isinstance(part, dict)
                    or part.get("type") != "image"
                    or part.get("mime_type") != "image/png"
                ):
                    continue
                try:
                    data = base64.b64decode(part.get("data"), validate=True)
                except (TypeError, ValueError, binascii.Error):
                    break
                if data.startswith(PNG) and data.endswith(b"IEND\xaeB\x60\x82"):
                    return data
    raise GenerationError("Gemini не вернул готовое PNG-изображение.")


def generate(prompt, reference=None):
    if not prompt.strip() or len(prompt) > 8000:
        raise GenerationError("Нужно описание сцены длиной до 8000 символов.")
    provider = os.getenv("OHP_IMAGE_PROVIDER", "stub")
    if provider == "stub":
        from .preview import preview_png

        try:
            return preview_png(reference)
        except ValueError as exc:
            raise GenerationError(str(exc)) from exc
    if provider != "gemini":
        raise GenerationError("OHP_IMAGE_PROVIDER должен быть stub или gemini.")
    key = os.getenv("GEMINI_API_KEY")
    if not key:
        raise GenerationError("Укажи GEMINI_API_KEY в окружении команды.")
    body = json.dumps(request_body(prompt, reference)).encode()
    client = HTTPSConnection("generativelanguage.googleapis.com", timeout=120)
    try:
        client.request(
            "POST",
            "/v1beta/interactions",
            body=body,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": key,
                "Api-Revision": "2026-05-20",
            },
        )
        response = client.getresponse()
        if response.status not in (200, 201):
            raise GenerationError(f"Gemini отклонил запрос (HTTP {response.status}).")
        raw = response.read(MAX_REPLY + 1)
        if len(raw) > MAX_REPLY:
            raise GenerationError("Ответ Gemini превысил лимит размера.")
        return output_png(json.loads(raw))
    except (OSError, HTTPException, ValueError):
        raise GenerationError(
            "Не удалось получить ответ Gemini. Запрос мог быть учтён провайдером."
        ) from None
    finally:
        client.close()


def render_draft(prompt_file: Path, output: Path, reference: Path | None):
    if output.suffix.lower() != ".png" or not output.parent.is_dir():
        raise GenerationError("Укажи файл .png в существующем каталоге.")
    prompt = prompt_file.read_text(encoding="utf-8")
    # Reserve the destination before a billable call, including across simultaneous CLI runs.
    lock = output.with_name(output.name + ".pending")
    try:
        lock.touch(exist_ok=False, mode=0o600)
    except FileExistsError:
        raise GenerationError(f"Генерация уже начата. Проверь файл {lock}.") from None
    try:
        if os.path.lexists(output):
            raise GenerationError("Выходной файл уже существует.")
        with NamedTemporaryFile(dir=output.parent) as draft:
            draft.write(generate(prompt, reference))
            draft.flush()
            os.link(draft.name, output)
    finally:
        lock.unlink()
