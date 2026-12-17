import type { Deal, Leg } from './watch-deals';
import { cents } from './watch-deals';
import type { FundingStatus } from './watch-funding';
import { supabase } from '@/integrations/supabase/client';

export type Shipment = {
  id: string;
  watch_id: string;
  origin: string;
  destination: string;
  courier: string;
  tracking: string;
  dispatched_at: string;
  finished_at: string | null;
  outcome: 'received' | 'returned' | null;
  note: string | null;
  fee_qar: number;
};

export async function listShipments(merchantId: string) {
  const { data, error } = await supabase
    .from('watch_shipments' as never)
    .select('*')
    .eq('merchant_id', merchantId)
    .order('dispatched_at', { ascending: false });
  if (error) throw error;
  return data as unknown as Shipment[];
}

export async function postShipment(op: string, payload: object) {
  const { error } = await supabase.rpc('watch_ship' as never, { op, payload } as never);
  if (error) throw new Error(error.message);
}

export function exchangePreview(outgoing: number, incoming: number, linked: boolean, legs: Leg[]) {
  const credit = linked ? 0 : Math.min(outgoing, incoming);
  const payable = incoming - credit,
    receivable = outgoing - credit;
  const paid = legs.reduce((sum, l) => sum + cents(l.amount, l.rate), 0);
  return { credit, payable, receivable, paid, remaining: linked ? 0 : Math.abs(payable - receivable) - paid };
}

export function refundPreview(deals: Deal[], funding: FundingStatus) {
  const rows = funding.accounts
    .map((a) => {
      const delta = deals.reduce(
        (net, d) =>
          net +
          d.payments
            .filter((p) => p.source === a.source && p.status === 'cleared' && !p.is_fee)
            .reduce((sum, p) => sum + (d.side === 'sell' ? -p.amount : p.amount), 0),
        0,
      );
      return { ...a, delta, after: Number((a.balance - a.held + delta).toFixed(8)) };
    })
    .filter((a) => a.delta !== 0);
  return {
    rows,
    blocked:
      rows.some((r) => r.after < 0) || deals.some((d) => d.payments.some((p) => p.status === 'pending')),
    fees: deals.reduce((sum, d) => sum + d.fee_qar, 0),
  };
}
