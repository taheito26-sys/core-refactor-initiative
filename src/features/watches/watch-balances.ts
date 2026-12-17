import { supabase } from '@/integrations/supabase/client';
import { buildStateFrom } from '@/lib/tracker-state';
import { deriveCashQAR, getAllAccountBalances, totalStock } from '@/lib/tracker-helpers';
import type { CashAccount, CashLedgerEntry, TrackerState } from '@/lib/tracker-helpers';

export function watchBalances(
  snapshot: Partial<TrackerState> | null,
  accounts: CashAccount[],
  ledger: CashLedgerEntry[],
) {
  const visible = accounts.filter((a) => a.status === 'active' && a.type !== 'merchant_custody');
  const balances = getAllAccountBalances(visible, ledger);
  return {
    usdt: totalStock(buildStateFrom(snapshot).derived),
    qar: deriveCashQAR(visible, ledger),
    accounts: visible.map(({ id, name, type, currency }) => ({
      id,
      name,
      type,
      currency,
      amount: balances.get(id) ?? 0,
    })),
  };
}

// Only the aggregate is shared with the customer session. The owner is
// resolved from the service-issued grant inside the database.
export async function loadWatchBalances(merchantId: string) {
  const { data, error } = await supabase.rpc('watch_shared_balances' as never);
  if (error) throw error;
  const result = data as unknown as ReturnType<typeof watchBalances> & {
    merchantId: string;
    generation: number | null;
  };
  if (!result || result.merchantId !== merchantId) throw Error('Watch connection changed');
  return result;
}
