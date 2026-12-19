"""Re-encode a captured PNG frame as a 1280x720 JPEG inside the gate's 256 KiB limit.

The gate wants a whole PNG or JPEG whose long side is at most 1280 pixels and whose short side is
at least 480, and at most 256 KiB of it. A 1280x720 render of this game is far too detailed for
quality 95, so the quality is stepped down until the file fits, starting high enough that the HUD
text stays sharp. Nothing about the picture is changed: no crop, no filter, no composite.

    python3 -I tools/to-jpeg.py captured.png screenshots/1-chase-canyon.jpg
"""

import sys

from PIL import Image

LIMIT_BYTES = 256 * 1024
TARGET_SIZE = (1280, 720)
QUALITY_LADDER = (92, 90, 88, 86, 84, 82, 80, 77, 74, 70, 66, 62)


def encode_within_limit(source_path: str, destination_path: str) -> None:
    image = Image.open(source_path).convert("RGB")
    if image.size != TARGET_SIZE:
        image = image.resize(TARGET_SIZE, Image.LANCZOS)
    for quality in QUALITY_LADDER:
        image.save(destination_path, "JPEG", quality=quality, optimize=True, progressive=False)
        with open(destination_path, "rb") as handle:
            written = len(handle.read())
        if written <= LIMIT_BYTES:
            print(f"{destination_path}: {image.size[0]}x{image.size[1]} q{quality} {written} bytes")
            return
    raise SystemExit(f"{destination_path}: still over {LIMIT_BYTES} bytes at the lowest quality")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("usage: to-jpeg.py <input.png> <output.jpg>")
    encode_within_limit(sys.argv[1], sys.argv[2])
