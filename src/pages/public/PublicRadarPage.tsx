import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Radar } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { MarketRadarCard } from '@/features/p2p/market-radar/MarketRadarCard';
import '@/features/p2p/p2p-market.css';

/**
 * Public, permanent home for the Qatar P2P Market Radar.
 *
 * The same component is mounted inside the merchant P2P page, but this route
 * is outside the auth guard so the radar can be bookmarked and shared. It only
 * reads public Binance market data; no account data is exposed.
 */
export default function PublicRadarPage() {
  const t = useT();
  const L = (en: string, ar: string) => (t.lang === 'ar' ? ar : en);

  useEffect(() => {
    document.title = L('Raseed Radar — Qatar P2P Market', 'رصيد رادار — سوق P2P القطري');
    const description = document.querySelector('meta[name="description"]');
    if (description) {
      description.setAttribute(
        'content',
        L(
          'Live Qatar P2P market radar: top 15 USDT merchants, price history, visible stock and a price coach that keeps you between rank #3 and #5.',
          'رادار مباشر لسوق P2P القطري: أعلى 15 تاجر USDT، تاريخ الأسعار، المخزون الظاهر ومدرب سعر يبقيك بين المراكز 3 و5.',
        ),
      );
    }
  }, [t.lang]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto w-full max-w-[1200px] px-3 py-4 sm:px-5 sm:py-6">
        <div className="pm-page" dir={t.isRTL ? 'rtl' : 'ltr'}>
          <header className="pm-header">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-primary">
                <Radar size={16} />
                <span className="text-[9px] font-extrabold uppercase tracking-[0.14em]">
                  {L('RASEED RADAR', 'رصيد رادار')}
                </span>
                <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[8px] font-bold text-emerald-500">
                  {L('PUBLIC · LIVE', 'عام · مباشر')}
                </span>
              </div>
              <h1 className="mt-1 text-[22px] font-extrabold tracking-tight sm:text-[28px]">
                {L('Qatar P2P market radar', 'رادار سوق P2P القطري')}
              </h1>
              <p className="mt-1 max-w-[680px] text-[10px] leading-5 text-muted-foreground">
                {L(
                  'Watch the top 15 USDT sellers on Binance Qatar, see what changed, and get a price that sits in the middle of the book — never the cheapest.',
                  'راقب أعلى 15 بائع USDT على Binance قطر، اعرف ما تغيّر، واحصل على سعر في منتصف السوق — وليس الأرخص أبدًا.',
                )}
              </p>
            </div>
            <Link
              to="/login"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[10px] font-bold text-primary-foreground transition hover:opacity-90"
            >
              {L('Open trader app', 'افتح تطبيق التاجر')}
              <ArrowUpRight size={13} />
            </Link>
          </header>

          <MarketRadarCard market="qatar" />

          <footer className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2 text-[9px] text-muted-foreground">
            <span>
              {L(
                'Public Binance P2P data. Not financial advice; verify the live book before posting an ad.',
                'بيانات Binance P2P عامة. ليست نصيحة مالية؛ تحقق من السوق المباشر قبل نشر إعلانك.',
              )}
            </span>
            <span className="font-mono">Raseed · Qatar · USDT/QAR</span>
          </footer>
        </div>
      </div>
    </div>
  );
}
