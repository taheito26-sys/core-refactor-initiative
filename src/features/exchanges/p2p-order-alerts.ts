/** A watch that has not completed a Binance check for this long is reported as not working. */
export const WATCH_STALE_MS = 5 * 60 * 1000;

export type P2PWatchHealth = 'off' | 'starting' | 'ok' | 'error' | 'stale';

interface WatchLike {
  enabled: boolean;
  last_ok_at: string | null;
  last_error: string | null;
  updated_at: string;
}

/** How the alert switch should describe the server's checks. */
export function p2pWatchHealth(watch: WatchLike | null | undefined, now: number): P2PWatchHealth {
  if (!watch?.enabled) return 'off';
  if (watch.last_error) return 'error';
  const lastOk = watch.last_ok_at ? new Date(watch.last_ok_at).getTime() : NaN;
  if (Number.isFinite(lastOk)) return now - lastOk > WATCH_STALE_MS ? 'stale' : 'ok';
  const since = new Date(watch.updated_at).getTime();
  return Number.isFinite(since) && now - since > WATCH_STALE_MS ? 'stale' : 'starting';
}

/** Web page for the order; the fallback whenever the Binance app cannot be opened. */
export function binanceOrderUrl(orderNumber: string): string {
  return `https://p2p.binance.com/en/fiatOrderDetail?orderNo=${encodeURIComponent(orderNumber)}`;
}

const BINANCE_ANDROID_PACKAGE = 'com.binance.dev';
const BINANCE_APP_PATH = '/c2c/orderDetail';

/** The Binance app's own `bnc://` link to the order (its trade chat opens from there). */
export function binanceAppUrl(orderNumber: string): string {
  return `bnc://app.binance.com${BINANCE_APP_PATH}?orderNo=${encodeURIComponent(orderNumber)}`;
}

/** Android intent that targets the Binance app and falls back to the web page by itself. */
export function binanceAndroidIntentUrl(orderNumber: string): string {
  const query = `?orderNo=${encodeURIComponent(orderNumber)}`;
  return (
    `intent://app.binance.com${BINANCE_APP_PATH}${query}#Intent;scheme=bnc;package=${BINANCE_ANDROID_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(binanceOrderUrl(orderNumber))};end`
  );
}

export interface OpenBinanceEnv {
  isNative: boolean;
  isAndroid: boolean;
  navigate: (url: string) => void;
  openWeb: (url: string) => void;
  /** True once the page was hidden, meaning the Binance app took over. */
  appTookOver: () => boolean;
  delayMs?: number;
}

/** Opens the order inside the Binance app, and on the web page only when the app is not there. */
export function openBinanceOrder(orderNumber: string, env: OpenBinanceEnv): void {
  const web = binanceOrderUrl(orderNumber);
  if (env.isAndroid && !env.isNative) {
    env.navigate(binanceAndroidIntentUrl(orderNumber));
    return;
  }
  env.navigate(binanceAppUrl(orderNumber));
  setTimeout(() => {
    if (!env.appTookOver()) env.openWeb(web);
  }, env.delayMs ?? 1500);
}
