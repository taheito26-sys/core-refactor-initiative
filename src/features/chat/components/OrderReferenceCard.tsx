import { ArrowLeftRight, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useNavigate } from 'react-router-dom';
import type { OrderReference } from '../lib/desk';

const money = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** The order a conversation is about, pinned above the messages. */
export function OrderReferenceCard({ order, isRTL }: { order: OrderReference; isRTL: boolean }) {
  const navigate = useNavigate();
  const tx = (en: string, ar: string) => (isRTL ? ar : en);
  return (
    <section className="chat-order-card" aria-label={tx('Order reference', 'مرجع الطلب')}>
      <p className="chat-order-ref">{tx('P2P Order reference', 'مرجع طلب P2P')} {order.reference.startsWith('#') ? order.reference : `#${order.reference}`}</p>
      <div className="chat-order-main">
        <strong>
          {order.amount !== null ? `${money(order.amount)} ${order.asset}` : order.asset}
          {order.rate !== null && ` @ ${order.rate} ${order.currency}`}
        </strong>
        {order.side && <span className={cn('chat-order-side', order.side === 'sell' && 'is-sell')}>{order.side === 'buy' ? tx('Buying', 'شراء') : tx('Selling', 'بيع')}</span>}
      </div>
      <div className="chat-order-foot">
        {order.status && <span>{tx('Status', 'الحالة')}: <em>{String(order.status).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}</em></span>}
        <button type="button" onClick={() => navigate('/trading/orders')}><ArrowLeftRight aria-hidden="true" />{tx('Transaction', 'المعاملة')}<ChevronRight aria-hidden="true" /></button>
      </div>
    </section>
  );
}
