import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/features/auth/auth-context';
import type { CashShareRow, ShareWrite } from './cash-shares-model';

/* cash_account_shares is newer than the generated client types, so it is reached through an untyped handle. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const shares = () => (supabase as unknown as { from: (table: string) => any }).from('cash_account_shares');
const missing = (error: { code?: string } | null) => error?.code === '42P01' || error?.code === 'PGRST205';

export interface Connection { merchantId: string; name: string }

/** Cash accounts I share, cash accounts shared with me, and the connected merchants I can share with. */
export function useCashShares() {
  const { merchantProfile, userId } = useAuth();
  const qc = useQueryClient();
  const myId = merchantProfile?.merchant_id || null;
  const channelId = useRef(Math.random().toString(36).slice(2));

  const query = useQuery({
    queryKey: ['cash-shares', myId],
    enabled: !!myId && !!userId,
    staleTime: 15_000,
    queryFn: async () => {
      const [mineRes, receivedRes, relRes] = await Promise.all([
        shares().select('*').eq('owner_merchant_id', myId),
        shares().select('*').eq('recipient_merchant_id', myId),
        supabase.from('merchant_relationships').select('merchant_a_id, merchant_b_id').eq('status', 'active').or(`merchant_a_id.eq.${myId},merchant_b_id.eq.${myId}`),
      ]);
      if (missing(mineRes.error) || missing(receivedRes.error)) return { mine: [], received: [], connections: [] as Connection[], tableMissing: true };
      if (mineRes.error) throw mineRes.error;
      if (receivedRes.error) throw receivedRes.error;
      if (relRes.error) throw relRes.error;

      const mine = (mineRes.data || []) as CashShareRow[];
      const received = (receivedRes.data || []) as CashShareRow[];
      const partnerIds = [...new Set((relRes.data || []).map(r => (r.merchant_a_id === myId ? r.merchant_b_id : r.merchant_a_id)))];
      const ids = [...new Set([...partnerIds, ...received.map(r => r.owner_merchant_id)])];
      const names = new Map<string, string>();
      if (ids.length) {
        const { data } = await supabase.from('merchant_profiles').select('merchant_id, display_name').in('merchant_id', ids);
        for (const p of data || []) names.set(p.merchant_id, p.display_name);
      }
      const connections: Connection[] = partnerIds.map(id => ({ merchantId: id, name: names.get(id) || id }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { mine, received, connections, tableMissing: false, names };
    },
  });

  const apply = useMutation({
    mutationFn: async (plan: { writes: ShareWrite[]; removeIds: string[] }) => {
      if (!myId || !userId) throw new Error('Missing merchant profile');
      if (plan.writes.length) {
        const { error } = await shares().upsert(plan.writes.map(w => ({ ...w, owner_user_id: userId })), { onConflict: 'owner_merchant_id,account_id,recipient_merchant_id' });
        if (error) throw error;
      }
      if (plan.removeIds.length) {
        const { error } = await shares().delete().in('id', plan.removeIds);
        if (error) throw error;
      }
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['cash-shares', myId] }); },
  });

  // A change on either side shows up without a reload. RLS limits which rows are announced.
  useEffect(() => {
    if (!myId) return;
    const channel = supabase.channel(`cash-shares-${myId}-${channelId.current}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cash_account_shares' }, () => { void qc.invalidateQueries({ queryKey: ['cash-shares', myId] }); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [myId, qc]);

  const data = query.data;
  const names = (data as { names?: Map<string, string> } | undefined)?.names;
  return {
    myId,
    isLoading: query.isLoading,
    tableMissing: data?.tableMissing || false,
    mine: data?.mine || [],
    received: data?.received || [],
    connections: data?.connections || [],
    nameOf: (merchantId: string) => names?.get(merchantId) || data?.connections.find(c => c.merchantId === merchantId)?.name || merchantId,
    apply: apply.mutateAsync,
    isSaving: apply.isPending,
    refresh: () => qc.invalidateQueries({ queryKey: ['cash-shares', myId] }),
  };
}
