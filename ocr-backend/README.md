# Optional ledger OCR service

The browser runs Tesseract locally by default. Leave `VITE_OCR_SERVICE_URL` unset to keep ledger images on the device. The optional service supports Arabic and English text in JPEG, PNG and WebP images.

## Deployment

1. Use Python 3.11 or newer. Install the dependencies and download the OCR models as the unprivileged runtime user during setup. Worker processes run with model downloads disabled.
2. Configure the server with the application's HTTPS `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Requests fail closed if verification is unavailable.
3. Route `POST /api/ocr/extract` through the application's HTTPS gateway to the private service. Forward the Authorization header. Limit request size to 10 MiB plus 16 KiB of multipart overhead. Apply per-IP limits before authentication. Disable body and Authorization logging, buffering to persistent storage and response caching.
4. Set the frontend build variable `VITE_OCR_SERVICE_URL=/api/ocr/extract` only after the route is available. External service URLs and redirects are refused. Old cross-origin configurations fall back to on-device OCR.

```bash
cd ocr-backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -c "import easyocr; easyocr.Reader(['ar', 'en'], gpu=False)"
uvicorn app:app --host 127.0.0.1 --port 9000 --workers 1
```

The service accepts a single multipart field named `image` and a signed-in Supabase user's bearer token. It verifies the identity before parsing the upload. Limits per process are four concurrent uploads, ten requests per user per minute and one OCR job. Each job has 45 seconds including model startup. Images must be at most 10 MiB, 16 megapixels and 8192 pixels per side. For multi-instance deployments enforce an aggregate quota at the gateway too.

Run `python -m unittest -v test_app` from this directory to test the upload boundary with simulated authentication and OCR. Before enabling the route, check a synthetic bilingual receipt with the installed models and confirm the response contains `text`, `engine` and `metadata`.
