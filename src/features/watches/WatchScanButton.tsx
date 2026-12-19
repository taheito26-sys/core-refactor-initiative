import { useEffect, useRef, useState } from 'react';
import { Camera, ImageUp, ScanLine, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { useT } from '@/lib/i18n';
import { loadReferenceIndex, resolveReference, type RefMatch } from './watch-reference';

export type ScanRead = RefMatch & { found: boolean };

type Detector = { detect: (source: ImageBitmapSource) => Promise<{ rawValue: string }[]> };
const makeDetector = (): Detector | null => {
  const Ctor = (window as unknown as { BarcodeDetector?: new () => Detector }).BarcodeDetector;
  try {
    return Ctor ? new Ctor() : null;
  } catch {
    return null;
  }
};

async function textFromImage(source: Blob | HTMLCanvasElement) {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1);
  try {
    const { data } = await worker.recognize(source);
    return data.text || '';
  } finally {
    await worker.terminate();
  }
}

/** Reads a barcode, QR code or printed reference number and fills the watch picker; typing stays available. */
export function WatchScanButton({ onRead }: { onRead: (watch: ScanRead) => void }) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const [cameraError, setCameraError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  async function finish(payload: string) {
    if (done.current) return;
    let match: RefMatch | null = null;
    try {
      match = resolveReference(payload, await loadReferenceIndex());
    } catch {
      match = null;
    }
    done.current = true;
    const reference = match?.reference ?? payload.trim().slice(0, 40);
    onRead({ brand: match?.brand ?? '', model: match?.model ?? '', reference, found: !!match });
    setOpen(false);
    toast(
      match
        ? { title: t('Watch found: ', 'تم العثور على الساعة: ') + match.brand + ' ' + match.model, description: t('Check the details below.', 'راجع البيانات أدناه.') }
        : {
            title: t('Code read: ', 'تمت قراءة الرمز: ') + reference,
            description: t('It is not in the catalogue. Choose the brand and model manually.', 'غير موجود في الكتالوج. اختر العلامة والموديل يدوياً.'),
          },
    );
  }

  useEffect(() => {
    if (!open) return;
    done.current = false;
    setCameraError(false);
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    let active = true;
    const detector = makeDetector();
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' } })
      .then((s) => {
        if (!active) return s.getTracks().forEach((x) => x.stop());
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => undefined);
        }
        if (detector)
          timer = window.setInterval(async () => {
            if (!video.current || video.current.readyState < 2 || done.current) return;
            const codes = await detector.detect(video.current).catch(() => []);
            if (codes[0]?.rawValue) void finish(codes[0].rawValue);
          }, 300);
      })
      .catch(() => active && setCameraError(true));
    return () => {
      active = false;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((x) => x.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function readStill(source: Blob | HTMLCanvasElement, bitmap: ImageBitmapSource) {
    setBusy(true);
    try {
      const codes = await makeDetector()?.detect(bitmap).catch(() => []);
      if (codes?.[0]?.rawValue) return void (await finish(codes[0].rawValue));
      const text = await textFromImage(source);
      const index = await loadReferenceIndex();
      if (resolveReference(text, index)) return void (await finish(text));
      toast({
        variant: 'destructive',
        title: t('No barcode or reference found', 'لم يتم العثور على رمز أو مرجع'),
        description: t('Hold the camera steady on the barcode or the printed reference, or type it below.', 'ثبّت الكاميرا على الباركود أو المرجع المطبوع، أو اكتبه بالأسفل.'),
      });
    } finally {
      setBusy(false);
    }
  }

  async function readFrame() {
    const v = video.current;
    if (!v?.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')?.drawImage(v, 0, 0);
    await readStill(canvas, canvas);
  }

  async function readFile(files: FileList | null) {
    const picked = files?.[0];
    if (file.current) file.current.value = '';
    if (picked) await readStill(picked, await createImageBitmap(picked));
  }

  return (
    <div className="sm:col-span-2">
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <ScanLine size={16} />
        {t('Scan barcode or reference', 'مسح الباركود أو المرجع')}
      </Button>
      <p className="mt-1 text-xs text-muted-foreground">
        {t('Scan the barcode or QR on the card or box, or the reference number, or type it below.', 'امسح الباركود أو رمز QR على البطاقة أو العلبة، أو رقم المرجع، أو اكتبه بالأسفل.')}
      </p>
      {open && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex flex-col gap-3 bg-black/90 p-4 text-white">
          <div className="flex items-center justify-between">
            <strong>{t('Scan barcode or reference', 'مسح الباركود أو المرجع')}</strong>
            <button type="button" aria-label={t('Close', 'إغلاق')} onClick={() => setOpen(false)}>
              <X />
            </button>
          </div>
          {cameraError ? (
            <p>{t('The camera is not available. Choose a photo or type the reference.', 'الكاميرا غير متاحة. اختر صورة أو اكتب المرجع.')}</p>
          ) : (
            <video ref={video} playsInline muted className="max-h-[55vh] w-full rounded-lg bg-black object-contain" />
          )}
          {!makeDetector() && !cameraError && (
            <p className="text-xs">{t('This browser cannot read barcodes live. Use "Read reference text" or choose a photo.', 'هذا المتصفح لا يقرأ الباركود مباشرة. استخدم "قراءة نص المرجع" أو اختر صورة.')}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy || cameraError} onClick={() => void readFrame()}>
              <Camera size={16} />
              {busy ? t('Reading…', 'جارٍ القراءة…') : t('Read reference text', 'قراءة نص المرجع')}
            </Button>
            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => void readFile(e.target.files)} />
            <Button type="button" variant="secondary" disabled={busy} onClick={() => file.current?.click()}>
              <ImageUp size={16} />
              {t('Choose a photo', 'اختيار صورة')}
            </Button>
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (typed.trim()) void finish(typed);
            }}
          >
            <input
              aria-label={t('Reference number', 'رقم المرجع')}
              className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-foreground"
              placeholder={t('Type the reference, e.g. 126500LN', 'اكتب المرجع، مثال 126500LN')}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            <Button type="submit">{t('Find', 'بحث')}</Button>
          </form>
        </div>
      )}
    </div>
  );
}
