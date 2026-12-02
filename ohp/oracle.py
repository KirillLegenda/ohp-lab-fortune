"""Deterministic V1 predictions. The order and normalization of the seed are public contracts."""

import hashlib
import json
import re
import unicodedata
from datetime import date
from functools import cache
from pathlib import Path

DATA = Path(__file__).parent / "data"


@cache
def catalog(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def person_name(value, label):
    text = (
        " ".join(unicodedata.normalize("NFC", value).split())
        if isinstance(value, str)
        else ""
    )

    def letter(char):
        return unicodedata.category(char)[0] in "LM"

    if (
        not 1 <= len(text) <= 60
        or not letter(text[0])
        or not letter(text[-1])
        or any(not letter(c) and c not in " -'’" for c in text)
    ):
        raise ValueError(f"{label}: только буквы, до 60 символов.")
    return text


def iso_date(value, earliest):
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value
    ):
        raise ValueError("Укажи дату в формате ГГГГ-ММ-ДД.")
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        raise ValueError("Такой даты не существует.") from None
    if not earliest <= parsed.year <= 2100:
        raise ValueError("Проверь год.")
    return parsed


def predict(data):
    first = person_name(data.get("firstName"), "Имя").lower()
    last = person_name(data.get("lastName"), "Фамилия").lower()
    birth = iso_date(data.get("birthDate"), 1900)
    exam = iso_date(data.get("examDate"), 2000)
    if exam < birth:
        raise ValueError("Нельзя сдавать лабу до собственного рождения.")
    raw_lab = str(data.get("labNumber")).strip()
    if not re.fullmatch(r"[0-9]{1,2}", raw_lab) or not int(raw_lab):
        raise ValueError("Номер лабы должен быть от 1 до 99.")
    lab = int(raw_lab)
    seed = ["OHP-FORTUNE-2026-V1", first, last, str(birth), str(exam), lab]
    digest = hashlib.sha256(
        json.dumps(seed, ensure_ascii=False, separators=(",", ":")).encode()
    ).digest()
    matvey = first in {"матвей", "matvey", "matvei"}
    god = (first, last, str(birth)) == ("сергей", "влад", "1998-07-03")
    percent = 100 if matvey or god else int.from_bytes(digest[:8], "big") % 101
    content = catalog("oracle.json")
    tier = next(t for t in content["tiers"] if percent <= t["max"])

    def pick(items, offset):
        return items[digest[offset] % len(items)]

    story = content["matvey"] if matvey else tier
    encounter, twist, ending = [
        pick(story[key], i)
        for i, key in enumerate(("encounters", "twists", "endings"), 13)
    ]
    verdict = "МАТВЕЙ. ВОПРОСОВ НЕТ." if matvey else pick(tier["titles"], 12)
    diagnosis = "matvey.hpp // найден" if matvey else pick(content["diagnoses"], 18)
    if god:
        verdict = "ТЫ ПРОСТО БОГ ПЛЮСОВ"
        encounter = "В аудиторию входит создатель вопросов. Лабораторная сама открывает ведомость."
        twist = "Матвей встаёт. Страуструп прячет черновик. Даже undefined behavior просит разрешения существовать."
        ending = "Ты не сдаёшь C++ — C++ сдаёт тебе. Все плюсы этой вселенной уже твои. static_assert(god_of_cpp);"
        diagnosis = "god_of_cpp.hpp // первоисточник"
    questions = catalog("questions.json")
    return {
        "percent": percent,
        "verdict": verdict,
        "description": f"{encounter} {twist} {ending}",
        "encounter": encounter,
        "twist": twist,
        "ending": ending,
        "mood": tier["mood"],
        "code": "GOD_OF_CPP" if god else tier["code"],
        "mark": "СОЗДАТЕЛЬ СТАНДАРТА" if god else tier["mark"],
        "ticket": digest[8:12].hex().upper(),
        "diagnosis": diagnosis,
        "bossQuote": pick(content["bossQuotes"], 19),
        "fictitiousDops": 0
        if matvey or god
        else max(0, (100 - percent) // 11 + digest[20] % 3 - 1),
        "meme": content["memes"][0] if matvey or god else pick(content["memes"], 16),
        "isMatvey": matvey,
        "isPlusGod": god,
        "question": questions[int.from_bytes(digest[21:23], "big") % len(questions)],
        "labNumber": lab,
        "examDate": str(exam),
    }
