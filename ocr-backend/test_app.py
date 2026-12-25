"""Test the HTTP boundary without downloading models or using a live session."""
import asyncio
from io import BytesIO
import os
import unittest
from unittest.mock import AsyncMock, Mock, patch

from fastapi.testclient import TestClient
from PIL import Image
import httpx

import app


class UploadTests(unittest.TestCase):
    def setUp(self):
        app.requests_by_user.clear()
        self.client = TestClient(app.app)
        self.client.headers["Authorization"] = "Bearer test"
        self.enterContext(patch.dict(os.environ, SUPABASE_URL="https://example.test", SUPABASE_PUBLISHABLE_KEY="test"))
        self.auth = self.enterContext(patch("httpx.AsyncClient.get", new_callable=AsyncMock))
        self.auth.return_value = httpx.Response(200, json={"id": "00000000-0000-4000-8000-000000000001"},
                                                request=httpx.Request("GET", "https://example.test"))
        self.ocr = self.enterContext(patch("app.recognize", new_callable=AsyncMock))
        self.ocr.return_value = {"text": "example"}
        buffer = BytesIO()
        Image.new("RGB", (16, 16)).save(buffer, "PNG")
        self.png = buffer.getvalue()

    def post(self, data=None, mime="image/png", **kwargs):
        return self.client.post("/api/ocr/extract", files={"image": ("image", data or self.png, mime)}, **kwargs)

    def test_valid(self):
        result = self.post()
        self.assertEqual(result.json(), {"text": "example"})
        self.assertEqual(result.headers["cache-control"], "no-store")
        self.ocr.assert_awaited_once_with(self.png)

    def test_auth_required(self):
        self.assertEqual(self.post(headers={"Authorization": ""}).status_code, 401)
        self.auth.assert_not_called()
        self.auth.return_value = httpx.Response(401)
        self.assertEqual(self.post().status_code, 401)
        self.auth.side_effect = httpx.ConnectError("offline")
        self.assertEqual(self.post().status_code, 503)
        self.ocr.assert_not_called()

    def test_format_and_limits(self):
        self.assertEqual(self.post(b"not an image").status_code, 400)
        self.assertEqual(self.post(mime="image/jpeg").status_code, 400)
        self.assertEqual(self.post(mime="image/svg+xml").status_code, 415)
        with patch("app.MAX_PIXELS", 25):
            self.assertEqual(self.post().status_code, 413)
        with patch("app.MAX_FILE", 8):
            self.assertEqual(self.post().status_code, 413)
        with patch("app.MAX_BODY", 16):
            self.assertEqual(self.post().status_code, 413)
            # A streamed body also has to respect the cap without a length header.
            result = self.client.post("/api/ocr/extract", content=iter([b"--test\r\n", b"x" * 30]),
                                      headers={"Content-Type": "multipart/form-data; boundary=test"})
            self.assertEqual(result.status_code, 413)
        self.ocr.assert_not_called()

    def test_concurrency_and_quota(self):
        with patch("app.workers", asyncio.Semaphore(0)):
            self.assertEqual(self.post().status_code, 429)
        for _ in range(9):
            self.assertEqual(self.post().status_code, 200)
        self.assertEqual(self.post().status_code, 429)
        self.assertEqual(self.ocr.await_count, 9)


class JobTests(unittest.IsolatedAsyncioTestCase):
    async def test_timeout_terminates_worker(self):
        proc = Mock(returncode=None, communicate=AsyncMock(), wait=AsyncMock())
        with patch("app.asyncio.create_subprocess_exec", return_value=proc), patch("app.WORKER_TIMEOUT", 0):
            with self.assertRaises(app.HTTPException) as raised:
                await app.recognize(b"dummy")
        self.assertEqual(raised.exception.status_code, 504)
        proc.kill.assert_called_once()
        proc.wait.assert_awaited_once()
