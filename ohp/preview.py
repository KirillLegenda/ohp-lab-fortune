"""Local stand-in for image generation, using the editor's selected reference."""

from io import BytesIO

from PIL import Image, ImageDraw, ImageOps

from .studio.photos import prepare_photo


def preview_png(reference):
    canvas = Image.new("RGB", (1024, 1024), "#17221c")
    if reference is not None:
        with reference.open("rb") as stream:
            clean = prepare_photo(stream)
        with Image.open(BytesIO(clean)) as photo:
            frame = ImageOps.contain(photo, (1024, 928))
            canvas.paste(frame, ((1024 - frame.width) // 2, (928 - frame.height) // 2))
    draw = ImageDraw.Draw(canvas)
    draw.text(
        (512, 976), "DEMO / LOCAL PREVIEW", font_size=38, anchor="mm", fill="#deefa1"
    )
    output = BytesIO()
    canvas.save(output, format="PNG")
    return output.getvalue()
