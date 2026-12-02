import os
from pathlib import Path


def public_dir():
    bundled = Path(__file__).with_name("public")
    default = (
        bundled if bundled.is_dir() else Path(__file__).resolve().parents[1] / "public"
    )
    return Path(os.getenv("OHP_PUBLIC_DIR", default)).resolve()
