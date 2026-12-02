import argparse
import json
import os
from datetime import date
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description="OHP maintenance commands")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser(
        "initialize", help="Apply migrations and seed bundled images atomically"
    )
    commands.add_parser("reminders", help="Send due VladDrop reminders")
    importer = commands.add_parser(
        "import-sqlite",
        help="Import a legacy D1 SQLite snapshot into a fresh installation",
    )
    importer.add_argument("snapshot")
    image = commands.add_parser(
        "render-meme", help="Render an unpublished PNG (local preview by default)"
    )
    image.add_argument("--prompt-file", type=Path, required=True)
    references = image.add_mutually_exclusive_group()
    references.add_argument(
        "--studio",
        action="store_true",
        help="Use approved editorial notes and selected photo",
    )
    references.add_argument(
        "--reference", type=Path, help="Optional character reference image"
    )
    image.add_argument("--output", type=Path, required=True)
    news = commands.add_parser(
        "news-digest", help="Print the RSS shortlist for a Moscow edition"
    )
    news.add_argument(
        "--date", type=date.fromisoformat, help="Edition date (YYYY-MM-DD)"
    )
    args = parser.parse_args()
    if args.command == "render-meme":
        from .gemini import GenerationError, render_draft

        try:
            if args.studio or (
                not args.reference and os.getenv("OHP_USE_STUDIO") == "true"
            ):
                from .studio.render import render_from_studio

                render_from_studio(args.prompt_file, args.output)
            else:
                from .assets import public_dir

                render_draft(
                    args.prompt_file,
                    args.output,
                    args.reference or public_dir() / "memes/saint.webp",
                )
        except (GenerationError, OSError, UnicodeError) as exc:
            parser.exit(1, f"{exc}\n")
        print(args.output)
        return
    if args.command == "news-digest":
        from .news import daily_digest

        try:
            result = daily_digest(args.date)
        except (RuntimeError, ValueError) as exc:
            parser.exit(1, f"{exc}\n")
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    if args.command == "reminders":
        from .reminders import run

        run()
    elif args.command == "import-sqlite":
        from .db import connect
        from .legacy_import import import_snapshot

        with connect() as db:
            import_snapshot(db, args.snapshot)
    else:
        from .db import connect, migrate
        from .media import seed

        with connect() as db:
            migrate(db)
            seed(db)


if __name__ == "__main__":
    main()
