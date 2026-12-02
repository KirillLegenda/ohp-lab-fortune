"""Store only decoded pixels. A studio upload is never a public media asset."""

from io import BytesIO

from PIL import Image, ImageOps

MAX_BYTES = 5 * 1024 * 1024


def prepare_photo(stream):
    data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("Фото должно быть не больше 5 МиБ.")
    try:
        with Image.open(BytesIO(data), formats=["JPEG", "PNG", "WEBP"]) as image:
            if image.width * image.height > 16_000_000 or getattr(
                image, "is_animated", False
            ):
                raise ValueError(
                    "Выбери одно неподвижное изображение до 16 мегапикселей."
                )
            image = ImageOps.exif_transpose(image).convert("RGB")
            image.thumbnail((1600, 1600))
            image.info.clear()
            out = BytesIO()
            image.save(out, format="JPEG", quality=88)
            return out.getvalue()
    except (OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise ValueError(
            "Не удалось прочитать изображение. Нужен JPEG, PNG или WebP."
        ) from exc
