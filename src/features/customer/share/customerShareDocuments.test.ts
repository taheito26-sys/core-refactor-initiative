import { describe, expect, it } from 'vitest';
import type { PublicStatement } from '@/features/stock/components/PublicStatementReport';
import {
  balanceAccountsFromStatements,
  balanceAfterPayment,
  balanceShareText,
  buildBalanceCardHtml,
  buildPaymentReceiptHtml,
  paymentReceiptNumber,
  paymentReceiptShareText,
  type BalanceCardData,
  type PaymentReceiptData,
} from './customerShareDocuments';

const at = (day: number) => new Date(2026, 10, day, 12).getTime();

const statement = (over: Partial<PublicStatement> = {}): PublicStatement => ({
  customerName: 'Mohamed',
  currency: 'QAR',
  totalLoaned: 1000,
  totalRepaid: 400,
  outstanding: 600,
  issueDate: '2026-11-01',
  orders: [
    { ref: 'ORD-INTERNAL1', date: at(1), amount: 1000, paid: 400, remaining: 600, settled: false, note: null },
  ],
  payments: [
    { date: at(2), amount: 400, note: 'ORD-HIDDEN · Customer-reported: Hassan', ref: 'ORD-HIDDEN', method: 'cash' },
  ],
  ...over,
});

describe('customer share documents', () => {
  it('reduces statements to one balance account per currency with the latest payment', () => {
    const accounts = balanceAccountsFromStatements([
      statement(),
      statement({ currency: 'EGP', totalLoaned: 5000, totalRepaid: 1000, outstanding: 4000, payments: [] }),
    ]);

    expect(accounts).toHaveLength(2);
    expect(accounts[0]).toMatchObject({ currency: 'QAR', outstanding: 600, lastPaymentAt: at(2), lastPaymentAmount: 400 });
    expect(accounts[1]).toMatchObject({ currency: 'EGP', outstanding: 4000, lastPaymentAt: null, lastPaymentAmount: null });
  });

  it('computes the unpaid balance immediately after a specific payment', () => {
    expect(balanceAfterPayment([statement()], 'QAR', at(2), 400)).toBe(600);
    expect(balanceAfterPayment([statement()], 'EGP', at(2), 400)).toBeNull();
  });

  it('excludes later orders and payments from a historical balance card', () => {
    const historical = statement({
      orders: [
        { ref: 'ORD-OLD', date: at(1), amount: 1000, paid: 400, remaining: 600, settled: false, note: null },
        { ref: 'ORD-LATER', date: at(20), amount: 900, paid: 0, remaining: 900, settled: false, note: null },
      ],
      payments: [
        { date: at(2), amount: 400, note: null, ref: null, method: 'cash' },
        { date: at(21), amount: 300, note: null, ref: null, method: 'bank' },
      ],
    });

    expect(balanceAccountsFromStatements([historical], at(10))[0]).toMatchObject({
      totalLoaned: 1000,
      totalRepaid: 400,
      outstanding: 600,
      lastPaymentAt: at(2),
    });
  });

  it('builds an Arabic balance card without internal order references', () => {
    const data: BalanceCardData = {
      customerName: 'محمد',
      asOf: at(30),
      accounts: balanceAccountsFromStatements([statement()]),
    };
    const html = buildBalanceCardHtml(data, 'ar');

    expect(html).toContain('dir="rtl"');
    expect(html).toContain('محمد');
    expect(html).toContain('600');
    expect(html).toContain('QAR');
    expect(html).not.toContain('ORD-');
    expect(balanceShareText(data, 'ar')).toContain('600 QAR');
  });

  it('builds a payment receipt that keeps a real note but strips system noise', () => {
    const data: PaymentReceiptData = {
      customerName: 'Mohamed',
      currency: 'QAR',
      amount: 400,
      paidAt: at(2),
      receiptNo: paymentReceiptNumber('QAR', at(2), 400),
      method: 'cash',
      giver: 'Hassan',
      note: 'ORD-HIDDEN · Customer-reported: Hassan',
      balanceAfter: 600,
    };
    const html = buildPaymentReceiptHtml(data, 'en');

    expect(html).toContain('PAYMENT RECEIPT');
    expect(html).toContain('Cash');
    expect(html).toContain('Hassan');
    expect(html).toContain('600 QAR');
    expect(html).not.toContain('ORD-');
    expect(html).not.toContain('Customer-reported');
    expect(paymentReceiptShareText(data, 'en')).toContain('400 QAR');
  });

  it('creates a receipt number that is stable and exposes no internal reference', () => {
    const first = paymentReceiptNumber('QAR', at(2), 400);
    expect(first).toBe(paymentReceiptNumber('QAR', at(2), 400));
    expect(first).toMatch(/^RCPT-\d{8}-\d{4}-[A-Z0-9]+-QAR$/);
    expect(first).not.toContain('ORD-');
  });
});
