import { useEffect, useState, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Download, Loader2, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { renderHtmlReportToPng, triggerBlobDownload } from '@/lib/htmlReportToPdf';

type Lang = 'en' | 'ar';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('Could not prepare the image'));
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Could not prepare the image'));
        return;
      }
      resolve(reader.result.split(',', 2)[1] ?? reader.result);
    };
    reader.readAsDataURL(blob);
  });
}

async function sharePng(blob: Blob, filename: string, title: string): Promise<'shared' | 'downloaded'> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { uri } = await Filesystem.writeFile({
        path: filename,
        data: await blobToBase64(blob),
        directory: Directory.Cache,
      });
      await Share.share({ files: [uri], title, dialogTitle: title });
      return 'shared';
    } catch (error) {
      if (!(error instanceof Error) || !/plugin is not implemented/i.test(error.message)) throw error;
    }
  }

  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title });
    return 'shared';
  }
  triggerBlobDownload(blob, filename);
  return 'downloaded';
}

export function CustomerShareSheet({
  open,
  onOpenChange,
  lang,
  title,
  filename,
  html,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lang: Lang;
  title: string;
  filename: string;
  html: string;
  /** Controls that change what the image shows. */
  children?: ReactNode;
}) {
  const L = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    setBusy(true);
    setError(null);
    setPreviewUrl(null);
    setBlob(null);

    renderHtmlReportToPng(html)
      .then(next => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(next);
        setBlob(next);
        setPreviewUrl(objectUrl);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, html]);

  const share = async () => {
    if (!blob) return;
    try {
      const result = await sharePng(blob, filename, title);
      if (result === 'downloaded') {
        toast.info(L('Image downloaded. Attach it in WhatsApp.', 'تم تنزيل الصورة. أرفقها في واتساب.'));
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      toast.error(err instanceof Error ? err.message : L('Could not share the image', 'تعذر مشاركة الصورة'));
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="max-h-[92dvh] overflow-y-auto"
        style={{ paddingBottom: 'calc(1.5rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))' }}
      >
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {L('Preview the card, then share it to WhatsApp or save it to your phone.', 'راجع البطاقة ثم شاركها على واتساب أو احفظها على هاتفك.')}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-4 pt-2">
          {children}
          <div className="flex min-h-[260px] items-center justify-center overflow-hidden rounded-2xl border border-border/60 bg-muted/30 p-3">
            {busy ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                {L('Preparing the image…', 'جارٍ تجهيز الصورة…')}
              </div>
            ) : error ? (
              <p className="max-w-sm text-center text-sm text-destructive">
                {L('Could not create the image.', 'تعذر إنشاء الصورة.')} {error}
              </p>
            ) : previewUrl ? (
              <img src={previewUrl} alt={title} className="max-h-[52dvh] w-auto max-w-full rounded-xl shadow-sm" />
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={share}
              disabled={!blob || busy}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white transition-opacity disabled:opacity-50"
            >
              <Share2 className="h-4 w-4" />
              {L('Share to WhatsApp', 'مشاركة على واتساب')}
            </button>
            <button
              type="button"
              onClick={() => blob && triggerBlobDownload(blob, filename)}
              disabled={!blob || busy}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 text-sm font-bold transition-colors hover:bg-muted disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              {L('Save image', 'حفظ الصورة')}
            </button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
