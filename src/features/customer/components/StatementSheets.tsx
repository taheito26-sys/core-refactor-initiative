import { useMemo, type ReactNode } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { buildHistoryLines, eventsFromLedger, eventsFromPublicStatement, type HistoryEvent } from '@/features/stock/utils/accountHistory';
import type { PublicStatement } from '@/features/stock/components/PublicStatementReport';

type Lang = 'en' | 'ar';
type LedgerMode = 'owed' | 'cash';

function Shell({ open, onOpenChange, lang, title, description, children }: { open: boolean; onOpenChange: (open: boolean) => void; lang: Lang; title: string; description: string; children: ReactNode }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" dir={lang === 'ar' ? 'rtl' : 'ltr'} className="max-h-[92dvh] overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">{description}</SheetDescription>
        </SheetHeader>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 8 }}>{open ? children : null}</div>
      </SheetContent>
    </Sheet>
  );
}

/** A customer-facing, spreadsheet-like account ledger: no internal references or notes. */
function CustomerLedger({ events, currency, lang, mode, asOfTs }: { events: HistoryEvent[]; currency: string; lang: Lang; mode: LedgerMode; asOfTs?: number }) {
  const L = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const cash = mode === 'cash';
  const lines = useMemo(() => buildHistoryLines(events).filter(line => asOfTs == null || line.ts <= asOfTs), [events, asOfTs]);
  const balance = lines.length ? lines[lines.length - 1].after : 0;
  const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const dateTime = (ts: number) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(ts));
  const balanceLabel = cash ? L('Balance', 'الرصيد') : L('Outstanding', 'المستحق');
  const movementTone = (kind: HistoryEvent['kind']) => (cash ? kind === 'charge' : kind === 'payment') ? '#16805b' : '#c93c59';

  return (
    <section aria-label={L('Account ledger', 'دفتر الحساب')} style={{ display: 'grid', gap: 12, fontFamily: 'inherit' }}>
      <div style={{ border: '1px solid var(--line, #e5e7eb)', borderRadius: 12, padding: '11px 13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, background: 'color-mix(in srgb, var(--brand, #2563eb) 5%, transparent)' }}>
        <span style={{ color: 'var(--muted, #6b7280)', fontSize: 12, fontWeight: 700 }}>{balanceLabel}</span>
        <b dir="ltr" style={{ fontSize: 20 }}>{fmt(balance)} {currency}</b>
      </div>

      {lines.length === 0 ? (
        <div style={{ color: 'var(--muted, #6b7280)', fontSize: 13, textAlign: 'center', padding: 18 }}>{L('No activity yet.', 'لا توجد حركة بعد.')}</div>
      ) : (
        <div style={{ overflowX: 'auto', border: '1px solid var(--line, #e5e7eb)', borderRadius: 12 }}>
          <table aria-label={L('Account ledger', 'دفتر الحساب')} style={{ width: '100%', minWidth: 500, borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ background: 'var(--muted-bg, #f8fafc)', color: 'var(--muted, #64748b)', textAlign: lang === 'ar' ? 'right' : 'left' }}>
                <th style={headerCell}>{L('Date & time', 'التاريخ والوقت')}</th>
                <th style={headerCell}>{cash ? L('Cash in', 'النقد الوارد') : L('New order', 'طلب جديد')}</th>
                <th style={headerCell}>{cash ? L('Cash out', 'النقد الصادر') : L('Cash received', 'النقد المستلم')}</th>
                <th style={headerCell}>{balanceLabel} ({currency})</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const increase = line.kind === 'charge';
                const firstColumn = cash ? increase : increase;
                return (
                  <tr key={line.id} style={{ background: index % 2 ? 'transparent' : 'color-mix(in srgb, var(--brand, #2563eb) 2%, transparent)' }}>
                    <td style={bodyCell}>{dateTime(line.ts)}</td>
                    <td dir="ltr" style={{ ...bodyCell, color: firstColumn ? movementTone(line.kind) : 'var(--muted, #94a3b8)', fontWeight: firstColumn ? 800 : 500 }}>{firstColumn ? fmt(line.amount) : '—'}</td>
                    <td dir="ltr" style={{ ...bodyCell, color: !firstColumn ? movementTone(line.kind) : 'var(--muted, #94a3b8)', fontWeight: !firstColumn ? 800 : 500 }}>{!firstColumn ? fmt(line.amount) : '—'}</td>
                    <td dir="ltr" style={{ ...bodyCell, fontWeight: 800 }}>{fmt(line.after)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const headerCell = { padding: '10px 12px', borderBottom: '1px solid var(--line, #e5e7eb)', fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap' } as const;
const bodyCell = { padding: '11px 12px', borderBottom: '1px solid var(--line, #e5e7eb)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } as const;

/** What the buyer owes: orders, cash received, and the remaining amount after each row. */
export function LoanStatementSheet({ open, onOpenChange, lang, statements, asOf }: { open: boolean; onOpenChange: (open: boolean) => void; lang: Lang; statements: PublicStatement[]; asOf?: string | null }) {
  const L = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const rounding = L('Rounding', 'تقريب');
  const prepared = useMemo(() => statements.map(st => ({ st, events: eventsFromPublicStatement(st, rounding) })), [statements, rounding]);
  const asOfTs = asOf ? new Date(`${asOf}T23:59:59.999`).getTime() : undefined;
  return (
    <Shell open={open} onOpenChange={onOpenChange} lang={lang} title={L('Account statement', 'كشف الحساب')} description={L('A simple list of orders, cash received, and the outstanding amount after each movement.', 'قائمة بسيطة بالطلبات والنقد المستلم والمبلغ المستحق بعد كل حركة.')}>
      {prepared.map(({ st, events }) => <CustomerLedger key={st.currency} events={events} currency={st.currency} lang={lang} mode="owed" asOfTs={asOfTs} />)}
    </Shell>
  );
}

/** Money moving in and out of a customer's cash or bank account, with the balance after each movement. */
export function CashStatementSheet({ open, onOpenChange, lang, accountName, currency, ledger, typeLabel }: {
  open: boolean; onOpenChange: (open: boolean) => void; lang: Lang; accountName: string; currency: string;
  ledger: Array<{ id: string; ts: number | string; direction: 'in' | 'out'; amount: number | string; type: string; note: string | null }>;
  typeLabel?: (type: string) => string;
}) {
  const L = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const events = useMemo(() => eventsFromLedger(ledger, typeLabel), [ledger, typeLabel]);
  return (
    <Shell open={open} onOpenChange={onOpenChange} lang={lang} title={accountName} description={L('A simple list of money in, money out, and the balance after each movement.', 'قائمة بسيطة بالنقد الوارد والصادر والرصيد بعد كل حركة.')}>
      <CustomerLedger events={events} currency={currency} lang={lang} mode="cash" />
    </Shell>
  );
}
