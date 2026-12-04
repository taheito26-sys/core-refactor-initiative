import { describe, expect, it } from 'vitest';
import { mergeTransactions, parseTransactionBatch, parseTransactionSms, txTab, txTitle } from '@/features/bank-sms/transactions';

const sms = (body: string, date = 1000, address = 'QNB') => ({ address, body, date });

describe('parseTransactionSms', () => {
  it('reads an incoming transfer with the sender name, account and balance', () => {
    const t = parseTransactionSms(sms('Dear Customer, QAR 8,000.00 has been credited to your account xxxx8100 from NOORA SAAD M A ALMARRI on 04/12/2026. Available balance QAR 52,000.00'))!;
    expect(t).toMatchObject({ direction: 'in', amount: 8000, currency: 'QAR', counterparty: 'NOORA SAAD M A ALMARRI', last4: '8100', balanceAfter: 52000 });
    expect(txTab(t)).toBe('income');
  });

  it('reads an outgoing transfer and names the receiver, not the own account', () => {
    const t = parseTransactionSms(sms('Transfer of QAR 3,850.00 to SAEED KHALED A K MOHAMED from A/C xxxx0790 ref 99812345'))!;
    expect(t).toMatchObject({ direction: 'out', channel: 'transfer', amount: 3850, counterparty: 'SAEED KHALED A K MOHAMED', reference: '99812345' });
    expect(txTab(t)).toBe('expenses');
  });

  it('reads a card purchase and uses the merchant as the name', () => {
    const t = parseTransactionSms(sms('Debit of QAR 150.00 from A/C xxxx1234 at CARREFOUR DOHA. Available balance: QAR 12,345.67'))!;
    expect(t).toMatchObject({ direction: 'out', amount: 150, counterparty: 'CARREFOUR DOHA', balanceAfter: 12345.67 });
  });

  it('reads Arabic messages and Arabic-Indic digits', () => {
    const t = parseTransactionSms(sms('تم إيداع ٥٬٠٠٠ ريال قطري في حسابك من أحمد علي. رصيدك المتاح ١٢٬٠٠٠'))!;
    expect(t).toMatchObject({ direction: 'in', amount: 5000, currency: 'QAR', counterparty: 'أحمد علي' });
  });

  it('falls back to the kind of movement when the message names no one', () => {
    const t = parseTransactionSms(sms('Transfer debit QAR 500.00 from A/C xxxx8100'))!;
    expect(t.counterparty).toBe('');
    expect(txTitle(t)).toBe('TRANSFER - DEBIT');
  });

  it('ignores OTPs, promotions and balance-only notices', () => {
    expect(parseTransactionSms(sms('Your OTP is 123456 for QAR 500 payment'))).toBeNull();
    expect(parseTransactionSms(sms('Get 5% back up to QAR 100 this weekend'))).toBeNull();
    expect(parseTransactionSms(sms('Available balance QAR 100.00'))).toBeNull();
  });
});

describe('mergeTransactions', () => {
  it('keeps each message once, newest first', () => {
    const a = parseTransactionBatch([sms('QAR 10 credited from ALI KHAN', 1000), sms('QAR 20 credited from OMAR NOUR', 2000)]);
    const merged = mergeTransactions(a, parseTransactionBatch([sms('QAR 10 credited from ALI KHAN', 1000), sms('QAR 30 credited from SARA LEE', 3000)]));
    expect(merged.map((t) => t.amount)).toEqual([30, 20, 10]);
  });
});
