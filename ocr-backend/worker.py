"""One bounded OCR job. Only structured results go to stdout."""

import json
import sys
from contextlib import redirect_stdout
from io import BytesIO

import easyocr
import numpy as np
from PIL import Image


def extract(data: bytes) -> dict:
    with Image.open(BytesIO(data)) as source:
        pixels = np.asarray(source.convert("RGB"))
    reader = easyocr.Reader(["ar", "en"], gpu=False, download_enabled=False, verbose=False)
    results = reader.readtext(pixels)
    lines = [str(entry[1]).strip() for entry in results if entry[1].strip()]
    confidence = sum(float(entry[2]) for entry in results) / len(results) if results else 0.0
    return {
        "text": "\n".join(lines), "engine": "easyocr",
        "metadata": {"language": ["ar", "en"], "lines": len(lines), "mean_confidence": confidence},
    }


if __name__ == "__main__":
    with redirect_stdout(sys.stderr):
        result = extract(sys.stdin.buffer.read())
    print(json.dumps(result))
