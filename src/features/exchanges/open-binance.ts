import { isAndroid, isNativeApp } from '@/platform/runtime';
import { openBinanceOrder } from './p2p-order-alerts';

/** Opens a Binance P2P order (and its buyer chat) in the installed Binance app. */
export function openBinanceOrderInApp(orderNumber: string): void {
  let hidden = false;
  const onHide = () => {
    if (document.visibilityState === 'hidden') hidden = true;
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', () => { hidden = true; }, { once: true });
  setTimeout(() => document.removeEventListener('visibilitychange', onHide), 3000);
  openBinanceOrder(orderNumber, {
    isNative: isNativeApp(),
    isAndroid: isAndroid(),
    navigate: (url) => { window.location.href = url; },
    openWeb: (url) => { window.open(url, '_blank', 'noopener,noreferrer'); },
    appTookOver: () => hidden,
  });
}
