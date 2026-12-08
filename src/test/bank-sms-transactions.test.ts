import { describe, expect, it } from 'vitest';
import { mergeTransactions, parseTransactionBatch, parseTransactionSms, reparseTransactions, txTab, txTitle } from '@/features/bank-sms/transactions';
import { loadTransactions } from '@/features/bank-sms/transactions-cache';

const sms = (body: string, date = 1000, address = 'QNB') => ({ address, body, date });

describe('parseTransactionSms', () => {
  it('reads an incoming transfer with the sender name, account and balance', () => {
    const t = parseTransactionSms(sms('Dear Customer, QAR 8,000.00 has been credited to your account xxxx8100 from NOORA SAAD M A ALMARRI on 04/12/2026. Available balance QAR 52,000.00'))!;
    expect(t).toMatchObject({ direction: 'in', amount: 8000, currency: 'QAR', counterparty: 'NOORA SAAD M A ALMARRI', last4: '8100', balanceAfter: 52000 });
    expect(txTab(t)).toBe('income');
  });

  it('reads the exact sender from a DukhanBank labeled transfer record', () => {
    const t = parseTransactionSms(sms(`Account PSV079 is credited with a FAWRAN transfer.
Amount : QAR 6000
Sender : ZAICHUN LIN
Alias : Leogogogo
Alias type : Other
Available balance is QAR 54834.87.
For queries call 8008555.`, 1000, 'DukhanBank'))!;
    expect(t).toMatchObject({
      sender: 'DukhanBank',
      direction: 'in',
      amount: 6000,
      currency: 'QAR',
      counterparty: 'ZAICHUN LIN',
      balanceAfter: 54834.87,
    });
    expect(txTitle(t)).toBe('ZAICHUN LIN');
  });

  it('reads the full sender name from an Al-Rayan FAWRAN message', () => {
    const t = parseTransactionSms(sms('Dear Customer, An amount of QAR 15000.00 was Credited to your Savings Account *******838100 as FAWRAN Payment from NAYEF SAEED A A ALQAHTANI Ref: 2612041239557302 on Fri 04/12/2026 at 12.39.57. Available Balance QAR 107974.60.', 1000, 'AL-RAYAN'))!;
    expect(t).toMatchObject({
      sender: 'AL-RAYAN',
      direction: 'in',
      amount: 15000,
      counterparty: 'NAYEF SAEED A A ALQAHTANI',
      reference: '2612041239557302',
      balanceAfter: 107974.6,
    });
    expect(txTitle(t)).toBe('NAYEF SAEED A A ALQAHTANI');
  });

  it('keeps separate DukhanBank 5,000 and 6,000 messages as two transactions', () => {
    const messages = [
      sms('Account PSV079 is credited with a FAWRAN transfer. Amount : QAR 6000 Sender : ZAICHUN LIN Available balance is QAR 54834.87.', 2000, 'DukhanBank'),
      sms('Account PSV079 is credited with a FAWRAN transfer. Amount : QAR 5000 Sender : ABDULLA MOHD E A Available balance is QAR 59834.87.', 1000, 'DukhanBank'),
    ];
    const transactions = parseTransactionBatch(messages);
    expect(transactions).toHaveLength(2);
    expect(transactions.map((t) => t.amount)).toEqual([6000, 5000]);
    expect(transactions.map((t) => t.counterparty)).toEqual(['ZAICHUN LIN', 'ABDULLA MOHD E A']);
    expect(transactions.reduce((sum, t) => sum + t.amount, 0)).toBe(11000);
    expect(new Set(transactions.map((t) => t.id)).size).toBe(2);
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

  it('uses the card merchant instead of the later suspicious-transaction notice', () => {
    const t = parseTransactionSms(sms('Dear Customer, Your Card xxxxxxxxxxxx5432 has been used for QAR 36.99 for Purchase at GOOGLE *GOOGLE* ONE 18M g.co/helppay#US on 03/12/2026 at 20:36:13. Available Balance: QAR 473.35. To inquire about suspicious transactions, please call 44254040.'))!;
    expect(t).toMatchObject({ direction: 'out', amount: 36.99, counterparty: 'GOOGLE *GOOGLE* ONE 18M g.co/helppay#US' });
  });

  it('keeps a second card merchant when the SMS ends with a security notice', () => {
    const t = parseTransactionSms(sms('Your card ending 7788 was used for QAR 12.50 for Purchase at AMAZON PRIME*MEMBERSHIP on 04/12/2026 at 09:15:00. Available Balance: QAR 460.85. For suspicious transactions, call 44254040 immediately.'))!;
    expect(t).toMatchObject({ direction: 'out', amount: 12.5, counterparty: 'AMAZON PRIME*MEMBERSHIP' });
  });

  it('reads the merchant before the by-your-card clause in Al-Rayan purchase alerts', () => {
    const t = parseTransactionSms(sms('Dear Customer, An amount of QAR 104.00 was debited from your Savings Account *******838100 on Wed 02/12/2026 at 18.10.47 due to Purchase at DOHA PETROL CENTRE LTD DOHA by your Debit Card ************9456. Available Balance: QAR 48487.60. To inquire about suspicious transactions, please call 44254040.', 1000, 'AL-RAYAN'))!;
    expect(t).toMatchObject({ direction: 'out', amount: 104, counterparty: 'DOHA PETROL CENTRE LTD DOHA' });
  });

  it('keeps FOR when it is part of the Al-Rayan merchant name', () => {
    const t = parseTransactionSms(sms('Dear Customer, An amount of QAR 13.00 was debited from your Savings Account *******838100 on Fri 04/12/2026 at 22.45.33 due to Purchase at SALAT BALADNA FOR TRADOHDOHA by your Debit Card ************6719. Available Balance: QAR 107961.60. To inquire about suspicious transactions, please call 44254040.', 1000, 'AL-RAYAN'))!;
    expect(t).toMatchObject({ direction: 'out', amount: 13, counterparty: 'SALAT BALADNA FOR TRADOHDOHA' });
  });

  it('does not truncate a merchant whose name contains a balance keyword', () => {
    const t = parseTransactionSms(sms('Your card ending 1122 was used for QAR 9.00 for Purchase at BALANCE CAFE on 05/12/2026 at 10:00:00. Available Balance: QAR 451.85. To inquire about suspicious transactions, please call 44254040.'))!;
    expect(t).toMatchObject({ direction: 'out', amount: 9, counterparty: 'BALANCE CAFE' });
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
    expect(parseTransactionSms(sms('Your OTP is 482913 to approve your GOOGLE purchase for QAR 36.99. Do not share this code.'))).toBeNull();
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

  it('collapses duplicate SMS copies with sender-label or millisecond differences', () => {
    const body = 'Account PSV079 is credited with a FAWRAN transfer. Amount : QAR 6000 Sender : ZAICHUN LIN Available balance is QAR 54834.87.';
    const first = parseTransactionSms(sms(body, 60000, 'DukhanBank'))!;
    const duplicate = parseTransactionSms(sms(body, 60300, 'Dukhan Bank'))!;
    const later = parseTransactionSms(sms(body, 120000, 'DukhanBank'))!;

    const merged = mergeTransactions([first], [duplicate, later]);
    expect(merged).toHaveLength(2);
    expect(merged.map((t) => t.timestamp)).toEqual([120000, 60000]);
  });

  it('reparses cached SMS bodies to update old sender names without combining rows', () => {
    const old = parseTransactionSms(sms('Account PSV079 is credited with a FAWRAN transfer. Amount : QAR 6000 Sender : ZAICHUN LIN Available balance is QAR 54834.87.', 2000, 'DukhanBank'))!;
    const cached = [{ ...old, counterparty: '' }];
    const refreshed = reparseTransactions(cached);
    expect(refreshed).toHaveLength(1);
    expect(refreshed[0]).toMatchObject({ id: old.id, amount: 6000, counterparty: 'ZAICHUN LIN' });
  });

  it('removes persisted duplicate rows with different legacy IDs', () => {
    const original = parseTransactionSms(sms('Account PSV079 is credited with a FAWRAN transfer. Amount : QAR 20000 Sender : FAHAD KHALID A H Available balance is QAR 79834.87.', 3000, 'DukhanBank'))!;
    localStorage.setItem('bank-sms-tx-cache:v2', JSON.stringify([original, { ...original, id: 'legacy-duplicate-id' }]));
    expect(loadTransactions()).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem('bank-sms-tx-cache:v2') || '[]')).toHaveLength(1);
    localStorage.removeItem('bank-sms-tx-cache:v2');
  });

  it('does not reuse the v1 cache that could contain a combined legacy amount', () => {
    localStorage.setItem('bank-sms-tx-cache:v1', JSON.stringify([{ id: 'legacy', amount: 11000 }]));
    expect(loadTransactions()).toEqual([]);
    expect(localStorage.getItem('bank-sms-tx-cache:v2')).toBe('[]');
  });
});
