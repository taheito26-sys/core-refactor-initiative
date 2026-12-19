import { supabase } from '@/integrations/supabase/client';
import { toSmallBase64 } from '@/features/shipments/read-screen';

export interface WatchReading {
  brand: string;
  model: string;
  reference: string;
  serialNumber: string;
}

export type ScanResult =
  | { status: 'ok'; watch: WatchReading }
  | { status: 'unavailable' }
  | { status: 'unreadable' };

const TIMEOUT_MS = 30_000;

/** Sends up to three photos (watch, dial, card or case back) to the server, which reads the watch details off them. */
export async function scanWatch(photos: Blob[]): Promise<ScanResult> {
  try {
    const images = await Promise.all(photos.slice(0, 3).map(async (p) => ({ image: await toSmallBase64(p), mediaType: 'image/jpeg' })));
    const { data, error } = await Promise.race([
      supabase.functions.invoke('read-watch', { body: { images } }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)),
    ]);
    if (error) return { status: 'unreadable' };
    if (data?.available === false) return { status: 'unavailable' };
    const w = data?.watch;
    return w && (w.brand || w.model) ? { status: 'ok', watch: w } : { status: 'unreadable' };
  } catch {
    return { status: 'unreadable' };
  }
}
