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
    --navy: #17384f;
    --navy-soft: #214562;
    --coral: #ef5a48;
    --ink: #243746;
    --muted: #71808b;
    --line: #dbe3e7;
    width: 900px;
    /* A phone share card, not a printed A4 page: the PNG should not carry
       half a page of empty space below the receipt. */
    min-height: 680px;
    padding: 54px 58px 42px;
    background: #ffffff;
    color: var(--ink);
    font-family: Tahoma, 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
    display: flex;
    flex-direction: column;
    position: relative;
    overflow: hidden;
  }
  .sheet::before {
    content: '';
    position: absolute;
    inset: 0 0 auto 0;
    height: 18px;
    background: var(--navy);
  }
  .sheet::after {
    content: '';
    position: absolute;
    inset: 18px 0 auto 0;
    height: 5px;
    background: var(--coral);
  }
  .top { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; }
  .brand { display: flex; align-items: center; gap: 14px; }
  .mark {
    width: 54px; height: 54px; border-radius: 16px;
    display: flex; align-items: center; justify-content: center;
    background: var(--navy); color: #fff; font-size: 28px; font-weight: 900;
    box-shadow: 0 8px 20px rgba(23,56,79,.18);
  }
  .brand b { display: block; color: var(--navy); font-size: 23px; letter-spacing: 1.5px; line-height: 1; }
  .brand span { display: block; color: var(--muted); font-size: 11px; margin-top: 6px; letter-spacing: .3px; }
  .doc { text-align: ${'var(--doc-align, right)'}; }
  .doc b { display: block; color: var(--navy); font-size: 15px; font-weight: 800; }
  .doc span { display: block; color: var(--muted); font-size: 12px; margin-top: 5px; }
  .rule { height: 1px; background: var(--line); margin: 30px 0 26px; }
  .hero { padding: 30px 32px 28px; border-radius: 20px; background: linear-gradient(135deg, #f4f8fb, #edf4f7); border: 1px solid #d8e5ea; position: relative; overflow: hidden; }
  .hero::after { content: ''; position: absolute; inset-inline-end: -40px; top: -60px; width: 210px; height: 210px; border-radius: 50%; background: rgba(33,69,98,.06); }
  .kicker { color: var(--muted); font-size: 13px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; }
  .amount { display: flex; align-items: baseline; gap: 12px; margin-top: 8px; direction: ltr; }
  .amount b { color: var(--navy); font-size: 58px; font-weight: 900; letter-spacing: -1.5px; line-height: 1; font-variant-numeric: tabular-nums; }
  .amount span { color: var(--muted); font-size: 19px; font-weight: 800; }
  .name { color: var(--ink); font-size: 25px; font-weight: 800; margin-top: 18px; }
  .asof { color: var(--muted); font-size: 13px; margin-top: 5px; }
  .status { display: inline-flex; align-items: center; gap: 7px; margin-top: 16px; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 800; }
  .status.open { color: #b23a2e; background: #fff0ed; border: 1px solid #f5c9c3; }
  .status.clear { color: #237a52; background: #eaf6f0; border: 1px solid #c6e6d6; }
  .status i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 22px; }
  .stat { border: 1px solid var(--line); border-radius: 14px; padding: 15px 16px; background: #fbfcfd; }
  .stat span { display: block; color: var(--muted); font-size: 11px; font-weight: 700; }
  .stat b { display: block; color: var(--navy); font-size: 21px; font-weight: 900; margin-top: 6px; font-variant-numeric: tabular-nums; }
  .stat small { color: var(--muted); font-size: 10px; font-weight: 700; }
  .bar-wrap { margin-top: 18px; padding: 14px 16px; border-radius: 14px; border: 1px solid var(--line); background: #fff; }
  .bar-head { display: flex; justify-content: space-between; color: var(--muted); font-size: 11px; font-weight: 700; margin-bottom: 8px; }
  .bar-head b { color: var(--navy); }
  .bar { height: 9px; border-radius: 999px; background: #e7eef1; overflow: hidden; direction: ltr; }
  .bar i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #2f9e6b, #4cc49a); }
  .accounts { margin-top: 22px; border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
  .accounts-head { background: var(--navy); color: #fff; font-size: 12px; font-weight: 800; padding: 11px 16px; }
  .account { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; padding: 11px 16px; border-top: 1px solid #edf1f3; font-size: 12px; }
  .account b { color: var(--navy); font-variant-numeric: tabular-nums; }
  .account span { color: var(--muted); }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-top: 24px; }
  .meta div { border-top: 1px solid var(--line); padding-top: 12px; }
  .meta span { display: block; color: var(--muted); font-size: 11px; font-weight: 700; }
  .meta b { display: block; color: var(--ink); font-size: 13px; margin-top: 5px; }
  .foot { margin-top: auto; padding-top: 26px; border-top: 1px solid var(--line); color: var(--muted); font-size: 10px; line-height: 1.6; text-align: center; }
  .foot b { color: var(--navy); }
  .receipt-head { display: flex; justify-content: space-between; align-items: center; gap: 20px; }
  .receipt-no { color: var(--muted); font-size: 12px; font-weight: 700; direction: ltr; }
  .receipt-hero { margin-top: 26px; padding: 30px 32px; border-radius: 20px; background: var(--navy); color: #fff; position: relative; overflow: hidden; }
  .receipt-hero::after { content: ''; position: absolute; inset-inline-end: -50px; bottom: -80px; width: 220px; height: 220px; border-radius: 50%; background: rgba(255,255,255,.06); }
  .receipt-hero .kicker { color: #c9d6df; }
  .receipt-hero .amount b { color: #fff; }
  .receipt-hero .amount span { color: #c9d6df; }
  .receipt-hero .name { color: #fff; font-size: 20px; }
  .receipt-hero .asof { color: #c9d6df; }
  .receipt-hero .status { background: rgba(76,196,154,.16); color: #9cf0d0; border: 1px solid rgba(156,240,208,.35); }
  .receipt-details { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 22px; }
  .detail { border: 1px solid var(--line); border-radius: 14px; padding: 15px 16px; background: #fbfcfd; }
  .detail span { display: block; color: var(--muted); font-size: 11px; font-weight: 700; }
  .detail b { display: block; color: var(--navy); font-size: 14px; margin-top: 6px; overflow-wrap: anywhere; }
  .note { margin-top: 16px; padding: 14px 16px; border-radius: 14px; background: #f5f1ed; border: 1px solid #e7ddd3; }
  .note span { display: block; color: #8a7766; font-size: 11px; font-weight: 700; }
  .note b { display: block; color: var(--ink); font-size: 14px; margin-top: 5px; }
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

export function balanceShareText(data: BalanceCardData, lang: ShareLang): string {
  const primary = data.accounts[0];
  if (!primary) return L(lang, 'My account balance from Raseed.', 'رصيد حسابي من Raseed.');
  return L(
    lang,
    `My Raseed account balance as of ${fmtDate(data.asOf, lang)}: ${fmt(primary.outstanding)} ${primary.currency} outstanding.`,
    `رصيد حسابي لدى Raseed حتى ${fmtDate(data.asOf, lang)}: ${fmt(primary.outstanding)} ${primary.currency} مستحق.`,
  );
}

export function paymentReceiptShareText(data: PaymentReceiptData, lang: ShareLang): string {
  return L(
    lang,
    `Payment receipt from Raseed: ${fmt(data.amount)} ${data.currency} on ${fmtDate(data.paidAt, lang)}.`,
    `إيصال دفع من Raseed: ${fmt(data.amount)} ${data.currency} بتاريخ ${fmtDate(data.paidAt, lang)}.`,
  );
}
