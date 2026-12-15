import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { CashStatementSheet, LoanStatementSheet } from '@/features/customer/components/StatementSheets';
import { buildHistoryLines, eventsFromLedger } from '@/features/stock/utils/accountHistory';
import type { PublicStatement } from '@/features/stock/components/PublicStatementReport';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const at = (m: number, d: number) => new Date(2026, m, d, 12).getTime();
const NOW = Date.now();
const statement = (over: Partial<PublicStatement> = {}): PublicStatement => ({
  customerName: 'Mohamed', currency: 'QAR', totalLoaned: 100000, totalRepaid: 65000, outstanding: 35000, issueDate: '2026-11-15',
  orders: [{ ref: 'ORD-1', date: NOW - 5 * 86400000, amount: 100000, paid: 65000, remaining: 35000, settled: false, note: 'Internal loan note' }],
  payments: [{ date: NOW - 2 * 86400000, amount: 50000, note: 'Customer-reported', ref: null }, { date: NOW - 86400000, amount: 15000, note: 'Another note', ref: null }],
  ...over,
});

const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map(cell => cell.textContent);

describe('LoanStatementSheet', () => {
  it('renders an Excel-like ledger with date/time, order, cash received, and outstanding only', () => {
    render(<LoanStatementSheet open onOpenChange={() => {}} lang="en" statements={[statement()]} />);
    const dialog = screen.getByRole('dialog');
    const table = within(dialog).getByRole('table', { name: 'Account ledger' });
    expect(within(table).getByText('Date & time')).toBeTruthy();
    expect(within(table).getByText('New order')).toBeTruthy();
    expect(within(table).getByText('Cash received')).toBeTruthy();
    expect(within(table).getByText('Outstanding (QAR)')).toBeTruthy();

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(cells(rows[0]).slice(1)).toEqual(['100,000', '—', '100,000']);
    expect(cells(rows[1]).slice(1)).toEqual(['—', '50,000', '50,000']);
    expect(cells(rows[2]).slice(1)).toEqual(['—', '15,000', '35,000']);
    expect(within(dialog).getByText('35,000 QAR')).toBeTruthy();
    expect(table.textContent).not.toContain('ORD-1');
    expect(table.textContent).not.toContain('Internal loan note');
    expect(table.textContent).not.toContain('Customer-reported');
  });

  it('uses the selected as-of date to hide later activity and show that day’s balance', () => {
    render(<LoanStatementSheet open onOpenChange={() => {}} lang="en" asOf="2026-11-25" statements={[statement({
      currency: 'QAR', totalLoaned: 1500, totalRepaid: 200, outstanding: 1300,
      orders: [
        { ref: 'before', date: at(10, 1), amount: 1000, paid: 200, remaining: 800, settled: false, note: null },
        { ref: 'after', date: at(10, 26), amount: 500, paid: 0, remaining: 500, settled: false, note: null },
      ],
      payments: [{ date: at(10, 20), amount: 200, note: null, ref: null }],
    })]} />);
    const table = screen.getByRole('table', { name: 'Account ledger' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(cells(rows[0]).slice(1)).toEqual(['1,000', '—', '1,000']);
    expect(cells(rows[1]).slice(1)).toEqual(['—', '200', '800']);
    expect(screen.getByText('800 QAR')).toBeTruthy();
    expect(table.textContent).not.toContain('500');
  });

  it('gives each currency its own simple ledger', () => {
    render(<LoanStatementSheet open onOpenChange={() => {}} lang="en" statements={[statement(), statement({ currency: 'EGP' })]} />);
    expect(within(screen.getByRole('dialog')).getAllByRole('table', { name: 'Account ledger' })).toHaveLength(2);
  });

  it('renders nothing while closed', () => {
    render(<LoanStatementSheet open={false} onOpenChange={() => {}} lang="en" statements={[statement()]} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('CashStatementSheet', () => {
  const ledger = [
    { id: 'a', ts: NOW - 6 * 86400000, direction: 'in' as const, amount: 10000, type: 'deposit', note: 'Salary' },
    { id: 'b', ts: NOW - 3 * 86400000, direction: 'out' as const, amount: 2500, type: 'withdrawal', note: 'Internal note' },
  ];

  it('renders cash movement as date/time, money in, money out, and balance only', () => {
    render(<CashStatementSheet open onOpenChange={() => {}} lang="en" accountName="Savings" currency="EGP" ledger={ledger} typeLabel={t => ({ deposit: 'Deposit', withdrawal: 'Withdrawal' } as Record<string, string>)[t] ?? t} />);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Savings')).toBeTruthy();
    const table = within(dialog).getByRole('table', { name: 'Account ledger' });
    expect(within(table).getByText('Cash in')).toBeTruthy();
    expect(within(table).getByText('Cash out')).toBeTruthy();
    expect(within(table).getByText('Balance (EGP)')).toBeTruthy();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(cells(rows[0]).slice(1)).toEqual(['10,000', '—', '10,000']);
    expect(cells(rows[1]).slice(1)).toEqual(['—', '2,500', '7,500']);
    expect(within(dialog).getByText('7,500 EGP')).toBeTruthy();
    expect(table.textContent).not.toContain('Deposit');
    expect(table.textContent).not.toContain('Salary');
  });

  it('reads in Arabic', () => {
    render(<CashStatementSheet open onOpenChange={() => {}} lang="ar" accountName="التوفير" currency="EGP" ledger={ledger} />);
    const table = screen.getByRole('table', { name: 'دفتر الحساب' });
    expect(within(table).getByText('التاريخ والوقت')).toBeTruthy();
    expect(within(table).getByText('النقد الوارد')).toBeTruthy();
    expect(within(table).getByText('الرصيد (EGP)')).toBeTruthy();
  });
});

describe('eventsFromLedger', () => {
  it('turns money in and out into a running balance', () => {
    const lines = buildHistoryLines(eventsFromLedger([
      { id: '1', ts: at(10, 1), direction: 'in', amount: '5000.000000', type: 'opening', note: null },
      { id: '2', ts: at(10, 2), direction: 'out', amount: 1200, type: 'withdrawal', note: null },
    ]));
    expect(lines.map(l => [l.before, l.after])).toEqual([[0, 5000], [5000, 3800]]);
  });
});
