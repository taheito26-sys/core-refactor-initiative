import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import type { CashAccount, CashLedgerEntry } from '@/lib/tracker-helpers';
import { MOBILE_MODAL_PADDING, MOBILE_SHEET_MAX_HEIGHT, MOBILE_SHEET_PADDING } from '@/lib/safe-area';

vi.mock('@/lib/i18n', () => ({
  useT: () => {
    const t = (key: string) => key;
    t.lang = 'en';
    t.isRTL = false;
    return t;
  },
}));

import { AccountLedgerModal } from '@/features/stock/components/CashManagement';

const account: CashAccount = {
  id: 'dukhan',
  name: 'Dukhan Bank',
  type: 'bank',
  currency: 'QAR',
  status: 'active',
  createdAt: 1,
};

const entry: CashLedgerEntry = {
  id: 'opening',
  ts: Date.UTC(2026, 11, 8, 12),
  type: 'opening',
  accountId: 'dukhan',
  direction: 'in',
  amount: 1000,
  currency: 'QAR',
};

describe('AccountLedgerModal safe-area geometry', () => {
  it('reserves the notch and home indicator around the sheet', () => {
    expect(MOBILE_MODAL_PADDING).toContain('max(12px, var(--safe-area-inset-top');
    expect(MOBILE_MODAL_PADDING).toContain('max(12px, var(--safe-area-inset-bottom');
    expect(MOBILE_MODAL_PADDING).toContain('max(12px, var(--safe-area-inset-left');
    expect(MOBILE_MODAL_PADDING).toContain('max(12px, var(--safe-area-inset-right');
    expect(MOBILE_SHEET_PADDING).toContain('calc(16px + var(--safe-area-inset-bottom');
    expect(MOBILE_SHEET_MAX_HEIGHT).toContain('100dvh');
    expect(MOBILE_SHEET_MAX_HEIGHT).toContain('--safe-area-inset-top');
    expect(MOBILE_SHEET_MAX_HEIGHT).toContain('--safe-area-inset-bottom');
  });

  it('renders the mobile ledger with the shared sheet geometry', () => {
    const { container } = render(
      <AccountLedgerModal
        account={account}
        entries={[entry]}
        accounts={[account]}
        balance={1000}
        typeLabels={{ opening: 'Opening' } as never}
        onClose={() => {}}
        isMobile
      />,
    );

    const root = container.querySelector('.tracker-root');
    expect(root).toBeTruthy();
    expect(root?.children).toHaveLength(2);
  });
});
