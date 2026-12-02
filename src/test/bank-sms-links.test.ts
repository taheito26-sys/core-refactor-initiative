import { describe, expect, it } from 'vitest';
import { decodeSmsLink, encodeSmsLink, officialBankName, planSmsReconciliation, unlinkedCandidates, upgradeSmsKey, type SmsLink } from '@/features/bank-sms/links';
import { accountToRow, rowToAccount } from '@/lib/cash-sync';
import type { CashAccount, CashLedgerEntry } from '@/lib/tracker-helpers';
import { parseBalanceSms, type ParsedBalance } from '@/features/bank-sms/parser';
import { applySmsBatch } from '@/features/bank-sms/cache';

const link: SmsLink = { sender: 'AL-RAYAN', last4: '6719', currency: 'QAR' };
const bank = (over: Partial<CashAccount> = {}): CashAccount => ({ id: 'b1', name: 'Rayan', type: 'bank', currency: 'QAR', status: 'active', createdAt: 1, smsLink: link, ...over });
const sms = (balance: number, at: number, over: Partial<ParsedBalance> = {}): ParsedBalance => ({ sender: 'AL-RAYAN', last4: '6719', currency: 'QAR', balance, smsTimestamp: at, ...over });
const deposit = (amount: number): CashLedgerEntry => ({ id: `d${amount}`, ts: 1, type: 'deposit', accountId: 'b1', direction: 'in', amount, currency: 'QAR' });

describe('sms link persistence', () => {
  it('round-trips through the notes column next to other markers', () => {
    const notes = encodeSmsLink('main account [[allow-negative]]', { ...link, appliedSmsAt: 42 });
    expect(decodeSmsLink(notes)).toEqual({ notes: 'main account [[allow-negative]]', link: { ...link, appliedSmsAt: 42 } });
    expect(decodeSmsLink('plain')).toEqual({ notes: 'plain' });
  });

  it('survives the cash_accounts row adapters with the overdraft flag', () => {
    const account = bank({ notes: 'n', allowNegative: true, smsLink: { ...link, appliedSmsAt: 7 } });
    const back = rowToAccount({ ...accountToRow(account, 'u'), is_merchant_account: false });
    expect(back.smsLink).toEqual({ ...link, appliedSmsAt: 7 });
    expect(back.allowNegative).toBe(true);
    expect(back.notes).toBe('n');
  });
});

describe('planSmsReconciliation', () => {
  it('sets a linked account to the newer SMS balance', () => {
    const [plan] = planSmsReconciliation([bank()], [deposit(10000)], [sms(7256.1, 100)], 500);
    expect(plan.appliedSmsAt).toBe(100);
    expect(plan.entry).toMatchObject({ type: 'reconcile', accountId: 'b1', direction: 'out', amount: 2743.9, ts: 500 });
  });

  it('ignores an SMS that is not newer than the one already applied', () => {
    expect(planSmsReconciliation([bank({ smsLink: { ...link, appliedSmsAt: 100 } })], [deposit(1)], [sms(5, 100)], 500)).toEqual([]);
  });

  it('only moves the applied time when the balance already matches', () => {
    const [plan] = planSmsReconciliation([bank()], [deposit(7256.1)], [sms(7256.1, 100)], 500);
    expect(plan).toEqual({ accountId: 'b1', appliedSmsAt: 100 });
  });

  it('uses the newest SMS of the linked bank only', () => {
    const [plan] = planSmsReconciliation([bank()], [], [sms(50, 100), sms(80, 300), sms(999, 400, { sender: 'QNB' })], 500);
    expect(plan.entry).toMatchObject({ direction: 'in', amount: 80 });
  });

  it('skips unlinked, inactive and currency-mismatched accounts', () => {
    const accounts = [bank({ id: 'x', smsLink: undefined }), bank({ id: 'y', status: 'inactive' }), bank({ id: 'z', currency: 'EGP' })];
    expect(planSmsReconciliation(accounts, [], [sms(5, 100)], 500)).toEqual([]);
  });

  it('a purchase marked as already paid by the bank is not taken twice', () => {
    // Bank paid 2,000 before the batch was recorded: the SMS shows 8,000 and
    // the paid-by-bank batch wrote no ledger entry, so nothing is corrected.
    const [plan] = planSmsReconciliation([bank({ smsLink: { ...link, appliedSmsAt: 100 } })], [deposit(8000)], [sms(8000, 200)], 500);
    expect(plan.entry).toBeUndefined();
  });
});

describe('unlinkedCandidates', () => {
  it('lists each unlinked, not ignored bank once with its newest balance', () => {
    const list = unlinkedCandidates(
      [sms(1, 10, { sender: 'QNB', last4: '1' }), sms(2, 20, { sender: 'QNB', last4: '2' }), sms(3, 30, { sender: 'DukhanBank', last4: '079' }), sms(4, 40)],
      [bank()],
      ['dukhanbank|QAR'],
    );
    expect(list.map(c => [c.sender, c.balance])).toEqual([['QNB', 2]]);
  });
});

describe('one bank, one balance', () => {
  it('takes the newest SMS of a bank whatever digits each message mentions', () => {
    const [plan] = planSmsReconciliation([bank()], [deposit(13265.6)], [sms(13265.6, 100, { last4: '9456' }), sms(13268.1, 200, { last4: '8100' }), sms(13190.6, 300, { last4: '6719' })], 500);
    expect(plan.appliedSmsAt).toBe(300);
    expect(plan.entry).toMatchObject({ direction: 'out', amount: 75 });
  });

  it('upgrades keys saved with message digits', () => {
    expect(upgradeSmsKey('AL-RAYAN|9456|QAR')).toBe('al-rayan|QAR');
    expect(upgradeSmsKey('al-rayan|QAR')).toBe('al-rayan|QAR');
  });

  it('uses the official bank name', () => {
    expect(officialBankName('AL-RAYAN')).toBe('Masraf Al Rayan');
    expect(officialBankName('DukhanBank')).toBe('Dukhan Bank');
    expect(officialBankName('QNB')).toBe('QNB');
    expect(officialBankName('Some-Bank')).toBe('Some Bank');
  });
});

describe('bank account balance, not card balance', () => {
  const account = { address: 'AL-RAYAN', date: 100, body: 'Dear Customer, An amount of QAR 15000.00 was Credited to your Savings Account *******838100 as FAWRAN Payment from NAYEF Ref: 2612021134584903 on Wed 02/12/2026 at 11.35.10. Available Balance QAR 28150.60.' };
  const card = { address: 'AL-RAYAN', date: 200, body: 'Dear Customer, Your Card xxxxxxxxxxxx5432 has been used for EGP 99 for Purchase at Talabat Pro Cairo EG on 02/12/2026 at 12:15:34. Available Balance: QAR  10.34.' };

  it('tells a card purchase from an account credit', () => {
    expect(parseBalanceSms(account)).toMatchObject({ kind: 'account', balance: 28150.6 });
    expect(parseBalanceSms(card)).toMatchObject({ kind: 'card', balance: 10.34 });
  });

  it('keeps the account balance even when a card SMS arrives later', () => {
    const cache = applySmsBatch({}, [account, card]);
    expect(Object.values(cache).map(e => e.balance)).toEqual([28150.6]);
    const [plan] = planSmsReconciliation([bank()], [], [parseBalanceSms(account)!, parseBalanceSms(card)!], 500);
    expect(plan.entry).toMatchObject({ direction: 'in', amount: 28150.6 });
    expect(plan.appliedSmsAt).toBe(100);
  });

  it('keeps the rule version through the notes column', () => {
    expect(decodeSmsLink(encodeSmsLink(null, { ...link, rule: 2, appliedSmsAt: 5 })).link).toMatchObject({ rule: 2, appliedSmsAt: 5 });
  });
});
