import { useEffect, useMemo, useState } from 'react';
import { Check, Link2, Search, X } from 'lucide-react';
import { parseBinanceUserNo } from './radar';
import type { RadarMerchant } from './useMarketRadar';
import './market-radar.css';

const priceText = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : value.toFixed(3);

const numberText = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: 0 });

const initial = (name: string) => (name.trim()[0] || '?').toUpperCase();

export function OwnAdLinkDialog({
  open,
  offers,
  currentUserNo,
  onClose,
  onLink,
  L,
}: {
  open: boolean;
  offers: RadarMerchant[];
  currentUserNo: string | null;
  onClose: () => void;
  onLink: (userNo: string) => void;
  L: (en: string, ar: string) => string;
}) {
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setError(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle || needle.includes('http') || parseBinanceUserNo(needle)) return offers;
    return offers.filter((offer) =>
      offer.nick.toLowerCase().includes(needle)
      || String(offer.rank) === needle
      || offer.userNo.toLowerCase().includes(needle),
    );
  }, [offers, query]);

  if (!open) return null;

  const link = (userNo: string) => {
    onLink(userNo);
    onClose();
  };

  const submit = () => {
    const parsed = parseBinanceUserNo(query);
    if (parsed) {
      link(parsed);
      return;
    }
    if (filtered.length === 1) {
      link(filtered[0].userNo);
      return;
    }
    setError(L(
      'Pick your merchant from the list, or paste your Binance profile link / merchant ID (starts with s).',
      'اختر تاجرك من القائمة، أو الصق رابط ملفك في Binance أو معرّف التاجر (يبدأ بحرف s).',
    ));
  };

  return (
    <div className="pmr-modal-backdrop" onClick={onClose}>
      <div
        className="pmr-modal"
        role="dialog"
        aria-modal="true"
        aria-label={L('Link your Binance ad', 'اربط إعلانك في Binance')}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="pmr-modal-head">
          <div>
            <span className="pmr-kicker"><Link2 size={13} /> {L('YOUR AD', 'إعلانك')}</span>
            <h3>{L('Link your Binance ad', 'اربط إعلانك في Binance')}</h3>
            <p>{L('Pick yourself from the top 15, or paste the profile link from the Binance app.', 'اختر نفسك من أعلى 15، أو الصق رابط الملف من تطبيق Binance.')}</p>
          </div>
          <button type="button" className="pmr-icon-btn" onClick={onClose} aria-label={L('Close', 'إغلاق')}><X size={17} /></button>
        </header>

        <div className="pmr-modal-search">
          <Search size={15} />
          <input
            autoFocus
            value={query}
            onChange={(event) => { setQuery(event.target.value); setError(null); }}
            onKeyDown={(event) => { if (event.key === 'Enter') submit(); }}
            placeholder={L('Search the top 15, or paste your profile link…', 'ابحث في أعلى 15، أو الصق رابط ملفك…')}
            aria-label={L('Search merchants or paste your Binance profile link', 'ابحث عن تاجر أو الصق رابط ملف Binance')}
            dir="auto"
          />
        </div>

        <div className="pmr-modal-list">
          {filtered.map((offer) => {
            const selected = offer.userNo === currentUserNo;
            return (
              <button
                key={offer.userNo}
                type="button"
                className={`pmr-modal-merchant ${selected ? 'is-selected' : ''}`}
                onClick={() => link(offer.userNo)}
              >
                <span className="pmr-avatar">{initial(offer.nick)}</span>
                <span className="pmr-modal-merchant-id">
                  <b dir="auto">{offer.nick}</b>
                  <small>#{offer.rank} · {numberText(offer.available)} USDT</small>
                </span>
                <span className="pmr-modal-merchant-price">{priceText(offer.price)} <small>QAR</small></span>
                {selected ? <Check size={16} className="pmr-modal-check" /> : <span className="pmr-modal-pick">{L('This is me', 'هذا أنا')}</span>}
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="pmr-modal-empty">
              {L('No merchant matches that search. Paste your Binance profile link below and press Link ad.', 'لا يوجد تاجر يطابق البحث. الصق رابط ملف Binance أدناه واضغط ربط الإعلان.')}
            </div>
          )}
        </div>

        <div className="pmr-modal-divider"><span>{L('or paste a link', 'أو الصق رابطًا')}</span></div>

        <div className="pmr-modal-actions">
          <button type="button" className="pmr-primary" onClick={submit}>
            <Link2 size={14} /> {L('Link this ad', 'اربط هذا الإعلان')}
          </button>
          <small>
            {L('Works with advertiserDetail links, userNo links, or the raw s… merchant ID.', 'يعمل مع روابط advertiserDetail أو userNo أو معرّف التاجر المباشر الذي يبدأ بـ s.')}
          </small>
        </div>

        {error && <p className="pmr-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
