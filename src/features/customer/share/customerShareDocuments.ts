import type { PublicStatement } from '@/features/stock/components/PublicStatementReport';
import { buildHistoryLines, eventsFromPublicStatement } from '@/features/stock/utils/accountHistory';
import { escapeHtml } from '@/features/stock/utils/loanStatementExport';
import { customerFacingDescription } from '@/features/customer/customerStatementText';

export type ShareLang = 'en' | 'ar';

export interface BalanceAccount {
  currency: string;
  totalLoaned: number;
  totalRepaid: number;
  outstanding: number;
  lastPaymentAt: number | null;
  lastPaymentAmount: number | null;
  /** Newest first; the card lists the latest few. */
  recentPayments?: { ts: number; amount: number }[];
}

export interface BalanceCardData {
  customerName: string;
  asOf: number;
  accounts: BalanceAccount[];
}

export interface PaymentReceiptData {
  customerName: string;
  currency: string;
  amount: number;
  paidAt: number;
  receiptNo: string;
  method?: 'cash' | 'bank' | null;
  giver?: string | null;
  note?: string | null;
  balanceAfter?: number | null;
}

const fmt = (n: number): string => n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

const fmtDate = (ts: number, lang: ShareLang): string => new Date(ts).toLocaleDateString(
  lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB',
  { day: 'numeric', month: 'long', year: 'numeric' },
);

/** Clock time as markup: digits stay left-to-right and the Arabic morning/evening marker follows them. */
const timeHtml = (ts: number, lang: ShareLang): string => {
  const d = new Date(ts);
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (lang !== 'ar') return `<bdi class="num">${String(d.getHours()).padStart(2, '0')}:${mm}</bdi>`;
  const hour12 = d.getHours() % 12 || 12;
  return `<bdi class="num">${hour12}:${mm}</bdi> ${d.getHours() < 12 ? 'ص' : 'م'}`;
};

/** A number or amount kept left-to-right inside right-to-left text so digits never reorder. */
const ltr = (text: string): string => `<bdi class="num">${escapeHtml(text)}</bdi>`;

const RECENT_PAYMENTS_SHOWN = 4;

const L = (lang: ShareLang, en: string, ar: string): string => (lang === 'ar' ? ar : en);

const dir = (lang: ShareLang): 'rtl' | 'ltr' => (lang === 'ar' ? 'rtl' : 'ltr');

const methodLabel = (method: PaymentReceiptData['method'], lang: ShareLang): string => {
  if (method === 'cash') return L(lang, 'Cash', 'نقدًا');
  if (method === 'bank') return L(lang, 'Bank transfer', 'تحويل بنكي');
  return L(lang, 'Confirmed by merchant', 'مؤكد من التاجر');
};

/**
 * The same loan accounts the statement uses, reduced to what a balance card
 * needs. Pass `asOf` for a historical card: charges and payments after that
 * cutoff are excluded, matching the Orders page's as-of balance.
 */
export function balanceAccountsFromStatements(statements: PublicStatement[], asOf: number | null = null): BalanceAccount[] {
  return statements.map(s => {
    const payments = (s.payments ?? []).filter(p => {
      const ts = Number(p.date);
      return Number.isFinite(ts) && (asOf == null || ts <= asOf);
    });
    const recentPayments = payments
      .map(p => ({ ts: Number(p.date), amount: Number(p.amount) || 0 }))
      .filter(p => Number.isFinite(p.ts))
      .sort((x, y) => y.ts - x.ts)
      .slice(0, RECENT_PAYMENTS_SHOWN);
    const last = payments.reduce<{ ts: number; amount: number } | null>((best, p) => {
      const ts = Number(p.date);
      if (!Number.isFinite(ts)) return best;
      return !best || ts > best.ts ? { ts, amount: Number(p.amount) || 0 } : best;
    }, null);
    if (asOf != null) {
      const totalLoaned = (s.orders ?? [])
        .filter(o => {
          const ts = Number(o.date);
          return Number.isFinite(ts) && ts <= asOf;
        })
        .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
      const totalRepaid = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      return {
        currency: s.currency,
        totalLoaned,
        totalRepaid,
        outstanding: totalLoaned - totalRepaid,
        lastPaymentAt: last?.ts ?? null,
        lastPaymentAmount: last?.amount ?? null,
        recentPayments,
      };
    }
    return {
      currency: s.currency,
      totalLoaned: Number(s.totalLoaned) || 0,
      totalRepaid: Number(s.totalRepaid) || 0,
      outstanding: Number(s.outstanding) || 0,
      lastPaymentAt: last?.ts ?? null,
      lastPaymentAmount: last?.amount ?? null,
      recentPayments,
    };
  });
}

/** The unpaid balance immediately after one payment, matched by its exact row. */
export function balanceAfterPayment(
  statements: PublicStatement[],
  currency: string,
  paidAt: number,
  amount: number,
): number | null {
  const statement = statements.find(s => s.currency === currency);
  if (!statement) return null;
  const rows = buildHistoryLines(eventsFromPublicStatement(statement, ''));
  const exact = rows.find(line =>
    line.kind === 'payment'
    && Math.abs(line.ts - paidAt) < 1000
    && Math.abs(line.amount - amount) < 0.01,
  );
  if (exact) return exact.after;
  const before = rows.filter(line => line.ts <= paidAt);
  return before.length ? before[before.length - 1].after : statement.outstanding;
}

/** A short, human-readable receipt number that does not expose an internal order reference. */
export function paymentReceiptNumber(currency: string, paidAt: number, amount: number): string {
  const d = new Date(paidAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const suffix = Math.abs(Math.round(amount)).toString(36).toUpperCase().slice(-4);
  return `RCPT-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}-${suffix}-${currency}`;
}

export const documentStyles = `
  * { box-sizing: border-box; }
  body { margin: 0; background: #eef2f6; }
  .sheet {
    --navy: #12324a;
    --navy-deep: #0b2233;
    --teal: #1f8a70;
    --coral: #e5533f;
    --ink: #1c2f3d;
    --muted: #5d6f7b;
    --line: #dde5ea;
    width: 900px;
    padding: 56px 52px 44px;
    background: #ffffff;
    color: var(--ink);
    font-family: Tahoma, 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
    text-align: start;
    display: flex;
    flex-direction: column;
    position: relative;
    overflow: hidden;
  }
  .sheet::before { content: ''; position: absolute; inset: 0 0 auto 0; height: 14px; background: var(--navy); }
  .num { direction: ltr; unicode-bidi: isolate; display: inline-block; font-variant-numeric: tabular-nums; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 24px; }
  .brand { display: flex; align-items: center; gap: 18px; }
  .mark { width: 72px; height: 72px; border-radius: 22px; display: flex; align-items: center; justify-content: center; background: var(--navy); color: #fff; font-size: 40px; font-weight: 900; }
  .brand b { display: block; color: var(--navy); font-size: 32px; letter-spacing: 2px; line-height: 1; }
  .brand span { display: block; color: var(--muted); font-size: 22px; margin-top: 8px; }
  .doc { text-align: end; }
  .doc b { display: block; color: var(--navy); font-size: 30px; font-weight: 800; }
  .doc span { display: block; color: var(--muted); font-size: 21px; margin-top: 6px; }
  .who { margin-top: 40px; }
  .who span { display: block; color: var(--muted); font-size: 22px; font-weight: 700; }
  .who b { display: block; color: var(--ink); font-size: 46px; font-weight: 800; margin-top: 8px; line-height: 1.25; }
  .hero { margin-top: 28px; padding: 40px 42px; border-radius: 30px; color: #fff; background: linear-gradient(135deg, var(--navy-deep), var(--navy)); }
  .hero.paid { background: linear-gradient(135deg, #0f4d3f, var(--teal)); }
  .kicker { color: rgba(255,255,255,.8); font-size: 28px; font-weight: 700; }
  .amount { display: flex; align-items: baseline; gap: 18px; margin-top: 14px; }
  .amount b { color: #fff; font-size: 112px; font-weight: 900; letter-spacing: -2px; line-height: 1.05; }
  .amount span { color: rgba(255,255,255,.85); font-size: 40px; font-weight: 800; }
  .hero-foot { display: flex; align-items: center; justify-content: space-between; gap: 20px; margin-top: 30px; padding-top: 26px; border-top: 2px solid rgba(255,255,255,.18); }
  .asof span { display: block; color: rgba(255,255,255,.72); font-size: 22px; }
  .asof b { display: block; color: #fff; font-size: 32px; font-weight: 800; margin-top: 6px; }
  .status { display: inline-flex; align-items: center; gap: 12px; padding: 12px 26px; border-radius: 999px; font-size: 26px; font-weight: 800; }
  .status.open { color: #ffe0da; background: rgba(229,83,63,.3); border: 2px solid rgba(255,190,181,.55); }
  .status.clear { color: #c9f7e3; background: rgba(255,255,255,.16); border: 2px solid rgba(201,247,227,.55); }
  .status i { width: 14px; height: 14px; border-radius: 50%; background: currentColor; }
  .section { margin-top: 34px; }
  .section h3 { margin: 0 0 14px; color: var(--navy); font-size: 30px; font-weight: 800; }
  .list { border: 2px solid var(--line); border-radius: 24px; overflow: hidden; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 18px; padding: 22px 28px; }
  .row + .row { border-top: 2px solid #edf1f4; }
  .row-date b { display: block; color: var(--ink); font-size: 30px; font-weight: 700; }
  .row-date span { display: block; color: var(--muted); font-size: 22px; margin-top: 4px; }
  .row-amt { color: var(--teal); font-size: 34px; font-weight: 900; }
  .row-amt small { font-size: 24px; font-weight: 800; color: var(--muted); margin-inline-start: 8px; }
  .row-out { color: var(--navy); font-size: 34px; font-weight: 900; }
  .empty { padding: 28px; color: var(--muted); font-size: 26px; text-align: center; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 28px; }
  .detail { border: 2px solid var(--line); border-radius: 22px; padding: 22px 26px; background: #f8fafb; }
  .detail span { display: block; color: var(--muted); font-size: 22px; font-weight: 700; }
  .detail b { display: block; color: var(--navy); font-size: 31px; margin-top: 10px; overflow-wrap: anywhere; }
  .detail small { display: block; color: var(--muted); font-size: 22px; margin-top: 4px; }
  .note { margin-top: 18px; padding: 22px 26px; border-radius: 22px; background: #f6f2ee; border: 2px solid #e7ddd3; }
  .note span { display: block; color: #7d6a58; font-size: 22px; font-weight: 700; }
  .note b { display: block; color: var(--ink); font-size: 27px; margin-top: 8px; line-height: 1.5; }
  .foot { margin-top: 36px; padding-top: 24px; border-top: 2px solid var(--line); color: var(--muted); font-size: 21px; line-height: 1.7; text-align: center; }
  .foot b { color: var(--navy); }
`;

export const sheetOpen = (lang: ShareLang): string => `<div class="sheet" dir="${dir(lang)}" lang="${lang}">`;

export const header = (lang: ShareLang, title: string, sub: string): string => `
  <div class="top">
    <div class="brand">
      <div class="mark">R</div>
      <div><b>RASEED</b><span>${L(lang, 'Customer portal', 'بوابة العملاء')}</span></div>
    </div>
    <div class="doc"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>
  </div>`;

export function buildBalanceCardHtml(data: BalanceCardData, lang: ShareLang): string {
  const accounts = data.accounts.length ? data.accounts : [{
    currency: 'QAR', totalLoaned: 0, totalRepaid: 0, outstanding: 0, lastPaymentAt: null, lastPaymentAmount: null,
  }];
  const primary = accounts[0];
  const settled = primary.outstanding <= 0.005;

  const payments = accounts
    .flatMap(a => (a.recentPayments ?? []).map(p => ({ ...p, currency: a.currency })))
    .sort((x, y) => y.ts - x.ts)
    .slice(0, RECENT_PAYMENTS_SHOWN);
  const paymentRows = payments.length
    ? payments.map(p => `
        <div class="row">
          <div class="row-date"><b>${fmtDate(p.ts, lang)}</b></div>
          <div class="row-amt">${ltr(fmt(p.amount))}<small>${escapeHtml(p.currency)}</small></div>
        </div>`).join('')
    : `<div class="empty">${L(lang, 'No payments yet', 'لا توجد دفعات بعد')}</div>`;

  const otherAccounts = accounts.length > 1 ? `
  <div class="section">
    <h3>${L(lang, 'Balance by currency', 'الرصيد حسب العملة')}</h3>
    <div class="list">${accounts.map(a => `
      <div class="row">
        <div class="row-date"><b>${escapeHtml(a.currency)}</b></div>
        <div class="row-out">${ltr(fmt(a.outstanding))}</div>
      </div>`).join('')}
    </div>
  </div>` : '';

  return `<!doctype html>
<html lang="${lang}" dir="${dir(lang)}">
<head><meta charset="utf-8" /><title>${escapeHtml(L(lang, 'Balance summary', 'ملخص الرصيد'))}</title>
<style>${documentStyles}</style></head>
<body>
${sheetOpen(lang)}
  ${header(lang, L(lang, 'Balance summary', 'ملخص الرصيد'), '')}

  <div class="who">
    <span>${L(lang, 'Customer', 'العميل')}</span>
    <b>${escapeHtml(data.customerName || L(lang, 'Customer', 'العميل'))}</b>
  </div>

  <div class="hero">
    <div class="kicker">${L(lang, 'Outstanding balance', 'الرصيد المستحق')}</div>
    <div class="amount"><b class="num">${escapeHtml(fmt(primary.outstanding))}</b><span>${escapeHtml(primary.currency)}</span></div>
    <div class="hero-foot">
      <div class="asof"><span>${L(lang, 'As of', 'حتى تاريخ')}</span><b>${fmtDate(data.asOf, lang)}</b></div>
      <div class="status ${settled ? 'clear' : 'open'}"><i></i>${settled ? L(lang, 'Settled', 'مسدد') : L(lang, 'Payment outstanding', 'يوجد رصيد مستحق')}</div>
    </div>
  </div>

  ${otherAccounts}

  <div class="section">
    <h3>${L(lang, 'Latest payments', 'آخر الدفعات')}</h3>
    <div class="list">${paymentRows}</div>
  </div>

  <div class="foot">
    ${L(lang, 'Issued from the Raseed customer portal.', 'صادر من بوابة عملاء Raseed.')}
    <b>${L(lang, 'Keep this for your records.', 'احتفظ بهذه البطاقة لسجلاتك.')}</b>
  </div>
</div>
</body></html>`;
}

export function buildPaymentReceiptHtml(data: PaymentReceiptData, lang: ShareLang): string {
  const note = customerFacingDescription(data.note || '');
  const balance = data.balanceAfter != null ? `${fmt(data.balanceAfter)} ${data.currency}` : '';
  return `<!doctype html>
<html lang="${lang}" dir="${dir(lang)}">
<head><meta charset="utf-8" /><title>${escapeHtml(L(lang, 'Payment receipt', 'إيصال دفع'))}</title>
<style>${documentStyles}</style></head>
<body>
${sheetOpen(lang)}
  ${header(lang, L(lang, 'PAYMENT RECEIPT', 'إيصال دفع'), ltr(data.receiptNo))}

  <div class="who">
    <span>${L(lang, 'Customer', 'العميل')}</span>
    <b>${escapeHtml(data.customerName || L(lang, 'Customer', 'العميل'))}</b>
  </div>

  <div class="hero paid">
    <div class="kicker">${L(lang, 'Payment received', 'دفعة مستلمة')}</div>
    <div class="amount"><b class="num">${escapeHtml(fmt(data.amount))}</b><span>${escapeHtml(data.currency)}</span></div>
    <div class="hero-foot">
      <div class="asof"><span>${L(lang, 'Date', 'التاريخ')}</span><b>${fmtDate(data.paidAt, lang)}</b></div>
      <div class="status clear"><i></i>${L(lang, 'Confirmed by merchant', 'مؤكد من التاجر')}</div>
    </div>
  </div>

  <div class="grid">
    <div class="detail"><span>${L(lang, 'Payment method', 'طريقة الدفع')}</span><b>${escapeHtml(methodLabel(data.method, lang))}</b></div>
    <div class="detail"><span>${L(lang, 'Cash giver', 'من سلّم المبلغ')}</span><b>${escapeHtml(data.giver || L(lang, 'Not specified', 'غير محدد'))}</b></div>
    <div class="detail"><span>${L(lang, 'Balance after payment', 'الرصيد بعد الدفعة')}</span><b>${balance ? ltr(balance) : L(lang, 'Not available', 'غير متاح')}</b></div>
    <div class="detail"><span>${L(lang, 'Time', 'الوقت')}</span><b>${timeHtml(data.paidAt, lang)}</b></div>
  </div>

  ${note ? `<div class="note"><span>${L(lang, 'Note', 'ملاحظة')}</span><b>${escapeHtml(note)}</b></div>` : ''}

  <div class="foot">
    ${L(lang, 'This receipt confirms a payment recorded in the Raseed customer portal. It is generated electronically and needs no signature.', 'يؤكد هذا الإيصال دفعة مسجلة في بوابة عملاء Raseed. صادر إلكترونياً ولا يحتاج إلى توقيع.')}
    <b>${L(lang, 'Keep this receipt for your records.', 'احتفظ بهذا الإيصال لسجلاتك.')}</b>
  </div>
</div>
</body></html>`;
}
