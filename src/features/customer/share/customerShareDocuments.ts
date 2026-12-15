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

const fmtDateTime = (ts: number, lang: ShareLang): string => {
  const time = new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${fmtDate(ts, lang)} · ${time}`;
};

const pct = (paid: number, total: number): number => (total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0);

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
      };
    }
    return {
      currency: s.currency,
      totalLoaned: Number(s.totalLoaned) || 0,
      totalRepaid: Number(s.totalRepaid) || 0,
      outstanding: Number(s.outstanding) || 0,
      lastPaymentAt: last?.ts ?? null,
      lastPaymentAmount: last?.amount ?? null,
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

const documentStyles = `
  * { box-sizing: border-box; }
  body { margin: 0; background: #eef2f6; }
  .sheet {
    --navy: #12324a;
    --navy-deep: #0b2233;
    --teal: #1f8a70;
    --coral: #ef5a48;
    --ink: #1c2f3d;
    --muted: #5d6f7b;
    --line: #d9e2e7;
    width: 900px;
    min-height: 1000px;
    padding: 64px 56px 48px;
    background: #ffffff;
    color: var(--ink);
    font-family: Tahoma, 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
    display: flex;
    flex-direction: column;
    position: relative;
    overflow: hidden;
  }
  .sheet::before { content: ''; position: absolute; inset: 0 0 auto 0; height: 22px; background: var(--navy); }
  .sheet::after { content: ''; position: absolute; inset: 22px 0 auto 0; height: 7px; background: var(--coral); }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 24px; }
  .brand { display: flex; align-items: center; gap: 20px; }
  .mark {
    width: 84px; height: 84px; border-radius: 24px;
    display: flex; align-items: center; justify-content: center;
    background: var(--navy); color: #fff; font-size: 46px; font-weight: 900;
  }
  .brand b { display: block; color: var(--navy); font-size: 38px; letter-spacing: 2px; line-height: 1; }
  .brand span { display: block; color: var(--muted); font-size: 22px; margin-top: 8px; }
  .doc { text-align: ${'var(--doc-align, right)'}; }
  .doc b { display: block; color: var(--navy); font-size: 26px; font-weight: 800; }
  .doc span { display: block; color: var(--muted); font-size: 20px; margin-top: 6px; }
  .rule { height: 2px; background: var(--line); margin: 36px 0 34px; }
  .hero, .receipt-hero {
    padding: 44px 44px 40px; border-radius: 32px; color: #fff; position: relative; overflow: hidden;
    background: linear-gradient(135deg, var(--navy-deep), var(--navy));
  }
  .receipt-hero { background: linear-gradient(135deg, #0f4d3f, var(--teal)); margin-top: 0; }
  .hero::after, .receipt-hero::after {
    content: ''; position: absolute; inset-inline-end: -70px; top: -90px; width: 300px; height: 300px;
    border-radius: 50%; background: rgba(255,255,255,.07);
  }
  .kicker { color: rgba(255,255,255,.78); font-size: 26px; font-weight: 700; }
  .amount { display: flex; align-items: baseline; gap: 18px; margin-top: 14px; direction: ltr; position: relative; }
  .amount b { color: #fff; font-size: 116px; font-weight: 900; letter-spacing: -3px; line-height: 1; font-variant-numeric: tabular-nums; }
  .amount span { color: rgba(255,255,255,.82); font-size: 40px; font-weight: 800; }
  .name { color: #fff; font-size: 38px; font-weight: 800; margin-top: 28px; position: relative; }
  .asof { color: rgba(255,255,255,.78); font-size: 24px; margin-top: 8px; position: relative; }
  .status { display: inline-flex; align-items: center; gap: 12px; margin-top: 26px; padding: 12px 24px; border-radius: 999px; font-size: 24px; font-weight: 800; position: relative; }
  .status.open { color: #ffd9d3; background: rgba(239,90,72,.28); border: 2px solid rgba(255,190,181,.55); }
  .status.clear, .receipt-hero .status { color: #c9f7e3; background: rgba(255,255,255,.16); border: 2px solid rgba(201,247,227,.55); }
  .status i { width: 14px; height: 14px; border-radius: 50%; background: currentColor; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 28px; }
  .stat { border: 2px solid var(--line); border-radius: 22px; padding: 22px 22px; background: #f8fafb; }
  .stat span { display: block; color: var(--muted); font-size: 22px; font-weight: 700; }
  .stat b { display: block; color: var(--navy); font-size: 40px; font-weight: 900; margin-top: 10px; font-variant-numeric: tabular-nums; }
  .stat small { color: var(--muted); font-size: 20px; font-weight: 700; }
  .bar-wrap { margin-top: 24px; padding: 24px 26px; border-radius: 22px; border: 2px solid var(--line); background: #fff; }
  .bar-head { display: flex; justify-content: space-between; color: var(--muted); font-size: 24px; font-weight: 700; margin-bottom: 14px; }
  .bar-head b { color: var(--teal); font-size: 28px; }
  .bar { height: 22px; border-radius: 999px; background: #e3ebef; overflow: hidden; direction: ltr; }
  .bar i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #1f8a70, #46c29c); }
  .accounts { margin-top: 28px; border: 2px solid var(--line); border-radius: 22px; overflow: hidden; }
  .accounts-head { background: var(--navy); color: #fff; font-size: 24px; font-weight: 800; padding: 18px 24px; }
  .account { display: grid; grid-template-columns: 1fr 1fr 1.6fr; gap: 14px; padding: 18px 24px; border-top: 2px solid #edf1f3; font-size: 24px; }
  .account b { color: var(--navy); font-variant-numeric: tabular-nums; }
  .account span { color: var(--muted); }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 32px; }
  .meta div { border-top: 2px solid var(--line); padding-top: 16px; }
  .meta span { display: block; color: var(--muted); font-size: 22px; font-weight: 700; }
  .meta b { display: block; color: var(--ink); font-size: 26px; margin-top: 8px; }
  .foot { margin-top: auto; padding-top: 36px; border-top: 2px solid var(--line); color: var(--muted); font-size: 20px; line-height: 1.6; text-align: center; }
  .foot b { color: var(--navy); font-size: 22px; }
  .receipt-no { color: var(--muted); font-size: 22px; font-weight: 700; direction: ltr; }
  .receipt-details { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 28px; }
  .detail { border: 2px solid var(--line); border-radius: 22px; padding: 22px 24px; background: #f8fafb; }
  .detail span { display: block; color: var(--muted); font-size: 22px; font-weight: 700; }
  .detail b { display: block; color: var(--navy); font-size: 30px; margin-top: 10px; overflow-wrap: anywhere; }
  .note { margin-top: 20px; padding: 22px 26px; border-radius: 22px; background: #f5f1ed; border: 2px solid #e7ddd3; }
  .note span { display: block; color: #7d6a58; font-size: 22px; font-weight: 700; }
  .note b { display: block; color: var(--ink); font-size: 26px; margin-top: 8px; }
`;

export function buildBalanceCardHtml(data: BalanceCardData, lang: ShareLang): string {
  const accounts = data.accounts.length ? data.accounts : [{
    currency: 'QAR', totalLoaned: 0, totalRepaid: 0, outstanding: 0, lastPaymentAt: null, lastPaymentAmount: null,
  }];
  const primary = accounts[0];
  const paidPct = pct(primary.totalRepaid, primary.totalLoaned);
  const settled = primary.outstanding <= 0.005;
  const lastPayment = primary.lastPaymentAt != null
    ? `${fmtDate(primary.lastPaymentAt, lang)}${primary.lastPaymentAmount != null ? ` · ${fmt(primary.lastPaymentAmount)} ${primary.currency}` : ''}`
    : L(lang, 'No payments yet', 'لا توجد دفعات بعد');
  const accountRows = accounts.length > 1 ? `
    <div class="accounts">
      <div class="accounts-head">${L(lang, 'Accounts by currency', 'الحسابات حسب العملة')}</div>
      ${accounts.map(a => `
        <div class="account">
          <span>${escapeHtml(a.currency)}</span>
          <b>${fmt(a.outstanding)}</b>
          <span>${L(lang, 'paid', 'مدفوع')} ${fmt(a.totalRepaid)} / ${fmt(a.totalLoaned)}</span>
        </div>`).join('')}
    </div>` : '';

  return `<!doctype html>
<html lang="${lang}" dir="${dir(lang)}">
<head><meta charset="utf-8" /><title>${escapeHtml(L(lang, 'Balance summary', 'ملخص الرصيد'))}</title>
<style>${documentStyles}</style></head>
<body>
<div class="sheet" style="--doc-align:${lang === 'ar' ? 'left' : 'right'};">
  <div class="top">
    <div class="brand">
      <div class="mark">R</div>
      <div><b>RASEED</b><span>${L(lang, 'Customer portal', 'بوابة العملاء')}</span></div>
    </div>
    <div class="doc"><b>${L(lang, 'BALANCE SUMMARY', 'ملخص الرصيد')}</b><span>${L(lang, 'Shareable account snapshot', 'لقطة حساب قابلة للمشاركة')}</span></div>
  </div>
  <div class="rule"></div>

  <div class="hero">
    <div class="kicker">${L(lang, 'Outstanding balance', 'الرصيد المستحق')}</div>
    <div class="amount"><b>${fmt(primary.outstanding)}</b><span>${escapeHtml(primary.currency)}</span></div>
    <div class="name">${escapeHtml(data.customerName || L(lang, 'Customer', 'العميل'))}</div>
    <div class="asof">${L(lang, 'As of', 'حتى')} ${fmtDate(data.asOf, lang)}</div>
    <div class="status ${settled ? 'clear' : 'open'}"><i></i>${settled ? L(lang, 'Settled', 'مسدد') : L(lang, 'Payment outstanding', 'يوجد رصيد مستحق')}</div>
  </div>

  ${accounts.length === 1 ? `
  <div class="grid">
    <div class="stat"><span>${L(lang, 'Total debt', 'إجمالي المديونية')}</span><b>${fmt(primary.totalLoaned)}</b><small>${escapeHtml(primary.currency)}</small></div>
    <div class="stat"><span>${L(lang, 'Paid', 'المدفوع')}</span><b>${fmt(primary.totalRepaid)}</b><small>${escapeHtml(primary.currency)}</small></div>
    <div class="stat"><span>${L(lang, 'Remaining', 'المتبقي')}</span><b>${fmt(primary.outstanding)}</b><small>${escapeHtml(primary.currency)}</small></div>
  </div>
  <div class="bar-wrap">
    <div class="bar-head"><span>${L(lang, 'Settlement progress', 'نسبة التسوية')}</span><b>${paidPct}%</b></div>
    <div class="bar"><i style="width:${paidPct}%"></i></div>
  </div>` : accountRows}

  <div class="meta">
    <div><span>${L(lang, 'Last payment', 'آخر دفعة')}</span><b>${escapeHtml(lastPayment)}</b></div>
    <div><span>${L(lang, 'Issued', 'صادر بتاريخ')}</span><b>${fmtDateTime(Date.now(), lang)}</b></div>
  </div>

  <div class="foot">
    ${L(lang, 'This summary is generated from the Raseed customer portal and reflects the account at the time shown above.', 'هذا الملخص صادر من بوابة عملاء Raseed ويعكس الحساب في الوقت الموضح أعلاه.')}<br />
    <b>${L(lang, 'Keep this snapshot for your records.', 'احتفظ بهذه اللقطة لسجلاتك.')}</b>
  </div>
</div>
</body></html>`;
}

export function buildPaymentReceiptHtml(data: PaymentReceiptData, lang: ShareLang): string {
  const note = customerFacingDescription(data.note || '');
  const balance = data.balanceAfter != null ? `${fmt(data.balanceAfter)} ${data.currency}` : L(lang, 'Not available', 'غير متاح');
  return `<!doctype html>
<html lang="${lang}" dir="${dir(lang)}">
<head><meta charset="utf-8" /><title>${escapeHtml(L(lang, 'Payment receipt', 'إيصال دفع'))}</title>
<style>${documentStyles}</style></head>
<body>
<div class="sheet" style="--doc-align:${lang === 'ar' ? 'left' : 'right'};">
  <div class="top">
    <div class="brand">
      <div class="mark">R</div>
      <div><b>RASEED</b><span>${L(lang, 'Customer portal', 'بوابة العملاء')}</span></div>
    </div>
    <div class="doc"><b>${L(lang, 'PAYMENT RECEIPT', 'إيصال دفع')}</b><span class="receipt-no">${escapeHtml(data.receiptNo)}</span></div>
  </div>
  <div class="rule"></div>

  <div class="receipt-hero">
    <div class="kicker">${L(lang, 'Payment confirmed', 'دفعة مؤكدة')}</div>
    <div class="amount"><b>${fmt(data.amount)}</b><span>${escapeHtml(data.currency)}</span></div>
    <div class="name">${escapeHtml(data.customerName || L(lang, 'Customer', 'العميل'))}</div>
    <div class="asof">${fmtDateTime(data.paidAt, lang)}</div>
    <div class="status"><i></i>${L(lang, 'Confirmed by merchant', 'مؤكد من التاجر')}</div>
  </div>

  <div class="receipt-details">
    <div class="detail"><span>${L(lang, 'Payment method', 'طريقة الدفع')}</span><b>${escapeHtml(methodLabel(data.method, lang))}</b></div>
    <div class="detail"><span>${L(lang, 'Cash giver', 'من سلّم المبلغ')}</span><b>${escapeHtml(data.giver || L(lang, 'Not specified', 'غير محدد'))}</b></div>
    <div class="detail"><span>${L(lang, 'Balance after payment', 'الرصيد بعد الدفعة')}</span><b>${escapeHtml(balance)}</b></div>
    <div class="detail"><span>${L(lang, 'Receipt date', 'تاريخ الإيصال')}</span><b>${fmtDate(data.paidAt, lang)}</b></div>
  </div>

  ${note ? `<div class="note"><span>${L(lang, 'Note', 'ملاحظة')}</span><b>${escapeHtml(note)}</b></div>` : ''}

  <div class="foot">
    ${L(lang, 'This receipt confirms a payment recorded in the Raseed customer portal. It is generated electronically and needs no signature.', 'يؤكد هذا الإيصال دفعة مسجلة في بوابة عملاء Raseed. صادر إلكترونياً ولا يحتاج إلى توقيع.')}<br />
    <b>${L(lang, 'Keep this receipt for your records.', 'احتفظ بهذا الإيصال لسجلاتك.')}</b>
  </div>
</div>
</body></html>`;
}
