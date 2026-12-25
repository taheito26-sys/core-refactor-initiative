const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'];
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

export interface OcrExtractionResult {
  text: string;
  ranOcr: boolean;
  engine: string;
  warning: string | null;
  metadata?: Record<string, unknown>;
}

export function validateImageFile(file: File): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (!IMAGE_EXTENSIONS.includes(ext)) return `Unsupported image type: .${ext || 'unknown'}`;
  if (file.size > MAX_IMAGE_SIZE) return 'Image exceeds 10MB limit';
  return null;
}

export function assessOcrTextQuality(text: string): { isValid: boolean; reason: string | null } {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const arabic = (normalized.match(/[\u0600-\u06FF]/g) || []).length;
  const digits = (normalized.match(/[0-9٠-٩]/g) || []).length;
  const symbols = (normalized.match(/[^\w\s\u0600-\u06FF]/g) || []).length;
  const total = Math.max(1, normalized.length);
  const symbolRatio = symbols / total;

  if (normalized.length < 8) return { isValid: false, reason: 'OCR output too short' };
  if (arabic + digits < 6) return { isValid: false, reason: 'OCR output lacks enough Arabic letters/digits' };
  if (symbolRatio > 0.35) return { isValid: false, reason: 'OCR output appears noisy/non-language' };
  return { isValid: true, reason: null };
}

export async function extractTextFromImage(file: File): Promise<OcrExtractionResult> {
  const validation = validateImageFile(file);
  if (validation) throw new Error(validation);

  // No hosted EasyOCR service is configured in this deployment. Read the
  // image locally instead of uploading it to an endpoint that does not exist.
  if (!import.meta.env.VITE_OCR_SERVICE_URL) {
    return extractTextLocally(file);
  }

  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 70_000);
  try {
    // Never forward a Supabase session to another origin or follow an upload redirect.
    const endpoint = new URL(import.meta.env.VITE_OCR_SERVICE_URL, location.origin);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
    if (endpoint.origin !== location.origin || (endpoint.protocol !== 'https:' && !local)
        || endpoint.pathname !== '/api/ocr/extract' || endpoint.search || endpoint.hash) {
      return extractTextLocally(file);
    }
    const { supabase } = await import('@/integrations/supabase/client');
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return extractTextLocally(file);
    const formData = new FormData();
    formData.append('image', file, 'ledger-image');
    const response = await fetch(endpoint.href, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.access_token}` },
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
      body: formData,
    });

    if (!response.ok) {
      throw new Error(`OCR backend request failed (${response.status})`);
    }

    const payload = await response.json() as {
      text?: string;
      engine?: string;
      metadata?: Record<string, unknown>;
    };

    const text = (payload.text || '').trim();
    const quality = assessOcrTextQuality(text);

    console.debug('[ledger-import:image] OCR ran', {
      ranOcr: true,
      engine: payload.engine || 'easyocr',
      textLength: text.length,
      quality: quality.reason || 'ok',
    });

    return {
      text,
      ranOcr: true,
      engine: payload.engine || 'easyocr',
      warning: quality.isValid ? null : (quality.reason || 'OCR output quality is low'),
      metadata: payload.metadata,
    };
  } catch {
    console.warn('[ledger-import:image] OCR backend unavailable, using local OCR');
    return extractTextLocally(file);
  } finally {
    clearTimeout(deadline);
  }
}

/**
 * The hosted EasyOCR service is optional. When it is not configured (or is
 * down), read the image in the browser so photo notes still work. Tesseract's
 * worker/core/language files are fetched from its CDN on first use.
 */
async function extractTextLocally(file: File): Promise<OcrExtractionResult> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('ara+eng', 1);
  try {
    const { data } = await worker.recognize(file);
    const text = (data.text || '').trim();
    const quality = assessOcrTextQuality(text);

    console.debug('[ledger-import:image] local OCR ran', {
      textLength: text.length,
      confidence: data.confidence,
      quality: quality.reason || 'ok',
    });

    return {
      text,
      ranOcr: true,
      engine: 'tesseract',
      warning: quality.isValid ? null : (quality.reason || 'OCR output quality is low'),
      metadata: { language: ['ar', 'en'], confidence: data.confidence },
    };
  } finally {
    await worker.terminate();
  }
}
