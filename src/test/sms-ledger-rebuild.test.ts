import { describe, expect, it } from 'vitest';
import { ledgerWithoutSmsEntries } from '@/features/bank-sms/links';

const ledger = [
  { id: 'sms-a1-100', accountId: 'a1' },
  { id: 'manual-1', accountId: 'a1' },
  { id: 'sms-a2-200', accountId: 'a2' },
];

describe('ledgerWithoutSmsEntries', () => {
  it('drops the SMS adjustments of the chosen accounts on an ordinary book', () => {
    expect(ledgerWithoutSmsEntries(ledger, new Set(['a1']), false).map(e => e.id)).toEqual(['manual-1', 'sms-a2-200']);
  });
  it('never removes a ledger entry on a shared-funds book', () => {
    expect(ledgerWithoutSmsEntries(ledger, new Set(['a1']), true)).toBe(ledger);
  });
});
