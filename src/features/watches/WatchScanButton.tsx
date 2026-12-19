import { useRef, useState } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { useT } from '@/lib/i18n';
import { scanWatch, type WatchReading } from './read-watch';

/** Reads the watch off one or more photos and hands the details back to the form; manual entry stays available. */
export function WatchScanButton({ onRead }: { onRead: (watch: WatchReading) => void }) {
  const ar = useT().isRTL;
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function pick(files: FileList | null) {
    const photos = Array.from(files ?? []);
    if (input.current) input.current.value = '';
    if (!photos.length) return;
    setBusy(true);
    const result = await scanWatch(photos);
    setBusy(false);
    if (result.status === 'ok') {
      onRead(result.watch);
      toast({ title: ar ? 'تمت قراءة الساعة، راجع البيانات' : 'Watch read. Check the details below' });
    } else if (result.status === 'unavailable') {
      toast({
        variant: 'destructive',
        title: ar ? 'المسح غير مفعّل بعد' : 'Scanning is not switched on yet',
        description: ar ? 'أدخل بيانات الساعة يدوياً.' : 'Enter the watch details manually.',
      });
    } else {
      toast({
        variant: 'destructive',
        title: ar ? 'تعذرت قراءة الساعة' : 'Could not read the watch',
        description: ar ? 'جرّب صورة أوضح للميناء أو بطاقة الضمان، أو أدخلها يدوياً.' : 'Try a clearer photo of the dial or warranty card, or enter it manually.',
      });
    }
  }

  return (
    <div className="sm:col-span-2">
      <input ref={input} type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => void pick(e.target.files)} />
      <Button type="button" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
        {busy ? (ar ? 'جارٍ قراءة الساعة…' : 'Reading the watch…') : ar ? 'مسح الساعة بالكاميرا' : 'Scan the watch'}
      </Button>
      <p className="mt-1 text-xs text-muted-foreground">
        {ar ? 'صوّر الميناء أو بطاقة الضمان أو ظهر الساعة (حتى 3 صور)، أو أدخل البيانات يدوياً أدناه.' : 'Photograph the dial, warranty card or case back (up to 3 photos), or enter the details manually below.'}
      </p>
    </div>
  );
}
