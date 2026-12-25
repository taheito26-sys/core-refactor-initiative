"""Optional, same-origin ledger OCR service. Run behind the application gateway."""

import asyncio
import json
import os
import sys
import time
from collections import OrderedDict
from io import BytesIO
from pathlib import Path
from uuid import UUID

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from PIL import Image
from starlette.formparsers import MultiPartException, MultiPartParser
from starlette.datastructures import UploadFile

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
MAX_FILE = 10 * 1024 * 1024
MAX_BODY = MAX_FILE + 16 * 1024  # Multipart headers and boundary.
MAX_PIXELS = 16_000_000
FORMATS = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}
WORKER_TIMEOUT = 45
uploads = asyncio.Semaphore(4)
workers = asyncio.Semaphore(1)
requests_by_user: OrderedDict[str, list[float]] = OrderedDict()


async def authenticated_user(request: Request) -> str:
    auth = request.headers.get("authorization", "")
    if not auth.startswith("Bearer ") or not auth[7:].strip():
        raise HTTPException(401, "Sign in required")
    base = os.getenv("SUPABASE_URL", "").rstrip("/")
    key = os.getenv("SUPABASE_PUBLISHABLE_KEY")
    if not base.startswith("https://") or not key:
        raise HTTPException(503, "Authentication unavailable")
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            result = await client.get(f"{base}/auth/v1/user", headers={"Authorization": auth, "apikey": key})
        if result.status_code in (400, 401, 403):
            raise HTTPException(401, "Invalid session")
        result.raise_for_status()
        return str(UUID(str(result.json()["id"])))
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        raise HTTPException(503, "Authentication unavailable") from None


def check_quota(user: str) -> None:
    now = time.monotonic()
    recent = [t for t in requests_by_user.get(user, []) if t > now - 60]
    if len(recent) >= 10:
        raise HTTPException(429, "OCR quota reached", headers={"Retry-After": "60"})
    requests_by_user[user] = [*recent, now]
    requests_by_user.move_to_end(user)
    if len(requests_by_user) > 4096:
        requests_by_user.popitem(last=False)


async def read_image(request: Request) -> bytes:
    if request.headers.get("content-type", "").split(";")[0].strip() != "multipart/form-data":
        raise HTTPException(415, "Expected a multipart image")
    length = request.headers.get("content-length")
    if length is not None:
        if not length.isdigit() or len(length) > 12:
            raise HTTPException(400, "Invalid upload length")
        if int(length) > MAX_BODY:
            raise HTTPException(413, "Upload too large")

    async def bounded_stream():
        total = 0
        async for chunk in request.stream():
            total += len(chunk)
            if total > MAX_BODY:
                # MultiPartParser closes partial spool files on MultiPartException.
                raise MultiPartException("Upload too large")
            yield chunk

    try:
        form = await MultiPartParser(request.headers, bounded_stream(), max_files=1, max_fields=0).parse()
    except MultiPartException as exc:
        if exc.message == "Upload too large":
            raise HTTPException(413, exc.message) from None
        raise HTTPException(400, "Invalid multipart upload") from None
    except ValueError:
        raise HTTPException(400, "Invalid multipart upload") from None
    try:
        image = form.get("image")
        if not isinstance(image, UploadFile) or image.content_type not in FORMATS:
            raise HTTPException(415, "Expected JPEG, PNG or WebP")
        data = await image.read(MAX_FILE + 1)
        if len(data) > MAX_FILE:
            raise HTTPException(413, "Image exceeds 10 MiB")
        try:
            with Image.open(BytesIO(data), formats=[FORMATS[image.content_type]]) as source:
                if source.width * source.height > MAX_PIXELS or max(source.size) > 8192:
                    raise HTTPException(413, "Image dimensions exceed limits")
                if getattr(source, "is_animated", False):
                    raise HTTPException(415, "Animated images are unsupported")
                source.verify()
        except Image.DecompressionBombError:
            raise HTTPException(413, "Image dimensions exceed limits") from None
        except (OSError, ValueError, SyntaxError):
            raise HTTPException(400, "Invalid image") from None
        return data
    finally:
        await form.close()


async def recognize(data: bytes) -> dict:
    # A cancelled thread would keep using CPU after the request timed out.
    proc = await asyncio.create_subprocess_exec(
        sys.executable, str(Path(__file__).with_name("worker.py")),
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        output, _ = await asyncio.wait_for(proc.communicate(data), timeout=WORKER_TIMEOUT)
        if proc.returncode:
            raise HTTPException(503, "OCR unavailable")
        return json.loads(output)
    except asyncio.TimeoutError:
        raise HTTPException(504, "OCR timed out") from None
    except ValueError:
        raise HTTPException(503, "OCR unavailable") from None
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()


@app.post("/api/ocr/extract")
async def extract_ocr(request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    if uploads.locked():
        raise HTTPException(429, "Too many uploads")
    async with uploads:
        check_quota(await authenticated_user(request))
        if workers.locked():
            raise HTTPException(429, "OCR busy")
        try:
            data = await asyncio.wait_for(read_image(request), timeout=15)
        except asyncio.TimeoutError:
            raise HTTPException(408, "Upload timed out") from None
        if workers.locked():
            raise HTTPException(429, "OCR busy")
        async with workers:
            return await recognize(data)
