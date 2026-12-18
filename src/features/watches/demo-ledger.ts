import { watchDemo } from './watch-demo';
import { sampleDirectory, type Contact } from './watch-directory';
import { cents, type Deal, type Leg, type Payment } from './watch-deals';
import type { WatchLocation, WatchItem } from './watch-inventory';
import type { FundingStatus } from './watch-funding';

export function initialDemo() {
  const { items, deals, opening } = watchDemo();
  return { items, deals, opening, directory: sampleDirectory(deals), revision: 'initial' };
}
export type DemoData = ReturnType<typeof initialDemo>;
type Account = keyof DemoData['opening'];
const uid = () => 'sample-' + crypto.randomUUID();
function requireDemo(condition: unknown, message = 'Invalid demo transaction'): asserts condition {
  if (!condition) throw Error(message);
}
function account(source: string): Account {
  if (source === 'stock' || source === 'USDT') return 'USDT';
  if (source === 'bank' || source === 'cash') return source;
  throw Error('Unknown demo account');
}
export function demoBalances(data: DemoData) {
  const balances = { ...data.opening };
  for (const d of data.deals) {
    for (const p of d.payments) {
      if (p.status !== 'cleared') continue;
      const key = account(p.source);
      const sign = d.side === 'buy' || p.is_fee ? -1 : 1;
      balances[key] = Number((balances[key] + sign * p.amount).toFixed(key === 'USDT' ? 8 : 2));
    }
  }
  return balances;
}
export function demoFunding(data: DemoData, ar: boolean): FundingStatus {
  const balances = demoBalances(data);
  return {
    pilot: true,
    revision: 1,
    openedAt: null,
    holds: [],
    accounts: [
      {
        source: 'stock',
        currency: 'USDT',
        held: 0,
        name: ar ? 'USDT تجريبي' : 'Demo USDT',
        balance: balances.USDT,
      },
      {
        source: 'bank',
        currency: 'QAR',
        held: 0,
        name: ar ? 'بنك تجريبي' : 'Demo bank',
        balance: balances.bank,
      },
      {
        source: 'cash',
        currency: 'QAR',
        held: 0,
        name: ar ? 'نقد تجريبي' : 'Demo cash',
        balance: balances.cash,
      },
    ],
  };
}
export function demoCycles(data: DemoData) {
  const purchases = new Map(data.deals.filter((d) => d.side === 'buy').map((d) => [d.watch_id, d]));
  const orders = new Map(data.deals.filter((d) => d.side === 'sell').map((d) => [d.watch_id, d]));
  return data.items.map((item) => ({
    item,
    purchase: purchases.get(item.id)!,
    order: orders.get(item.id) ?? null,
  }));
}

type RecordInput = Partial<Omit<Contact, 'kind'>> & {
  kind?: 'customer' | 'supplier' | 'location';
  country?: string;
  location_type?: string;
};
export function changeDirectory(
  data: DemoData,
  args: { entry?: RecordInput; deal?: string; contact?: string },
) {
  const { contacts, locations, links } = data.directory;
  if (!args.entry) {
    const d = data.deals.find((d) => d.id === args.deal);
    const c = contacts.find((c) => c.id === args.contact && c.active);
    requireDemo(d && c && !links[d.id] && c.kind === (d.side === 'buy' ? 'supplier' : 'customer'));
    links[d.id] = c.id;
    return '';
  }
  const e = args.entry;
  const id = e.id || uid(),
    name = e.name?.trim(),
    city = e.city?.trim() || '';
  const active = e.active !== false;
  requireDemo(name);
  if (e.kind === 'location') {
    requireDemo(city);
    const i = locations.findIndex((l) => l.id === id);
    requireDemo(!e.id || i !== -1);
    requireDemo(
      !locations.some(
        (l) =>
          l.id !== id &&
          l.name.toLowerCase() === name.toLowerCase() &&
          l.city.toLowerCase() === city.toLowerCase(),
      ),
      'Duplicate record',
    );
    if (!active)
      requireDemo(
        !data.items.some((w) => w.current_location_id === id) &&
          !data.deals.some((d) => !d.delivered_at && d.location_id === id),
        'Location still in use',
      );
    const location: WatchLocation = {
      id,
      name,
      city,
      active,
      country: e.country || null,
      location_type: e.location_type || 'store',
    };
    if (i < 0) locations.unshift(location);
    else locations[i] = location;
  } else {
    requireDemo(e.kind === 'customer' || e.kind === 'supplier');
    const i = contacts.findIndex((c) => c.id === id && c.kind === e.kind);
    requireDemo(!e.id || i !== -1);
    const phone = e.phone?.trim() || null;
    if (active)
      requireDemo(
        !contacts.some(
          (c) =>
            c.id !== id &&
            c.active &&
            c.kind === e.kind &&
            c.name.toLowerCase() === name.toLowerCase() &&
            c.phone === phone,
        ),
        'Duplicate record',
      );
    const contact: Contact = {
      id,
      kind: e.kind,
      name,
      city,
      phone,
      active,
      email: e.email || null,
      notes: e.notes || null,
    };
    if (i < 0) contacts.unshift(contact);
    else contacts[i] = contact;
  }
  return id;
}

type Input = {
  action: 'buy' | 'sell' | 'pay' | 'deliver' | 'clear' | 'cancel' | 'move';
  dealId?: string;
  version?: number;
  watchId?: string;
  payment?: string;
  party?: string;
  contactId?: string;
  location?: string;
  currency?: string;
  price?: string;
  rate?: string;
  date?: string;
  serial?: string;
  reference?: string;
  brand?: string;
  model?: string;
  credit?: string;
  delivered?: boolean;
  deliveryLocation?: string;
  legs?: Leg[];
};

function newPayment(l: Leg): Payment {
  const key = account(l.source),
    amount = Number(l.amount),
    rate = Number(l.rate);
  const value = cents(l.amount, l.rate);
  requireDemo(Number.isSafeInteger(value) && value > 0 && amount > 0 && rate > 0);
  requireDemo(key === 'USDT' || rate === 1);
  requireDemo(!l.pending || (key === 'bank' && !l.fee));
  requireDemo(key !== 'bank' || l.reference.trim(), 'Bank reference required');
  return {
    source: l.source,
    currency: key === 'USDT' ? 'USDT' : 'QAR',
    id: uid(),
    amount,
    rate,
    value_qar: value / 100,
    is_fee: l.fee,
    reference: l.reference || null,
    status: l.pending ? 'pending' : 'cleared',
    funding_op: null,
  };
}
function apply(data: DemoData, input: Input, swap?: { id: string; credit: number }) {
  const { items, deals, directory } = data;
  const validLocation = (id?: string) => directory.locations.some((l) => l.active && l.id === id);
  const now = new Date().toISOString();
  const action = input.action;
  if (action === 'move') {
    const w = items.find((w) => w.id === input.watchId);
    requireDemo(w && w.status === 'in_stock' && validLocation(input.location));
    w.current_location_id = input.location!;
    return w.id;
  }
  let d: Deal;
  if (action === 'buy' || action === 'sell') {
    const buy = action === 'buy';
    const total = cents(input.price ?? '', input.rate ?? '');
    const party = input.party?.trim();
    requireDemo(
      party &&
        validLocation(input.location) &&
        input.currency &&
        input.date &&
        total > 0 &&
        Number.isSafeInteger(total),
    );
    let w: WatchItem,
      cost: number | null = null;
    if (buy) {
      const serial = input.serial?.trim() || null;
      requireDemo(
        !serial || !items.some((w) => w.serial_number?.toLowerCase() === serial.toLowerCase()),
        'Duplicate serial number',
      );
      requireDemo(input.brand?.trim() && input.model?.trim());
      w = {
        id: uid(),
        brand: input.brand!.trim(),
        model: input.model!.trim(),
        serial_number: serial,
        reference: input.reference?.trim() || null,
        category: 'new',
        condition: 'new',
        status: 'in_transit',
        current_location_id: null,
        created_at: now,
        acquisition_date: input.date,
        notes: null,
        provenance_notes: null,
        provenance_source: party,
      };
      items.unshift(w);
    } else {
      const selected = items.find((w) => w.id === input.watchId);
      const purchase = deals.find((d) => d.watch_id === input.watchId && d.side === 'buy');
      requireDemo(
        selected?.status === 'in_stock' &&
          purchase?.delivered_at &&
          !deals.some((d) => d.watch_id === input.watchId && d.side === 'sell'),
        'Watch unavailable',
      );
      requireDemo(input.date >= purchase.deal_date, 'Sale predates purchase');
      w = selected;
      cost = Number((purchase.total_qar + purchase.fee_qar).toFixed(2));
    }
    d = {
      id: uid(),
      side: action,
      ...(swap && { exchange_id: swap.id, exchange_mode: 'swap', trade_in_qar: swap.credit / 100 }),
      watch_id: w.id,
      party,
      deal_date: input.date,
      location_id: input.location!,
      currency: input.currency,
      price: Number(input.price),
      total_qar: total / 100,
      cost_qar: cost,
      paid_qar: 0,
      fee_qar: 0,
      profit_qar: null,
      payments: [],
      credit_terms: input.credit || null,
      delivery_location_id: null,
      delivered_at: null,
      version: 0,
    };
    deals.unshift(d);
    const kind = buy ? 'supplier' : 'customer';
    let contact = input.contactId;
    if (!contact) {
      const matches = directory.contacts.filter(
        (c) => c.active && c.kind === kind && c.name.toLowerCase() === party.toLowerCase(),
      );
      if (!matches.length) contact = changeDirectory(data, { entry: { name: party, kind } });
      else if (matches.length === 1) contact = matches[0].id;
    }
    if (contact) changeDirectory(data, { deal: d.id, contact });
  } else {
    const existing = deals.find((d) => d.id === input.dealId);
    requireDemo(existing && existing.version === input.version, 'Deal changed');
    d = existing;
  }
  if (action === 'clear' || action === 'cancel') {
    const p = d.payments.find((p) => p.id === input.payment && p.status === 'pending');
    requireDemo(p);
    p.status = action === 'clear' ? 'cleared' : 'cancelled';
  } else if (action !== 'deliver') {
    for (const leg of input.legs ?? []) {
      const payment = newPayment(leg);
      // Round the two valuations first, then settle their exact QAR difference.
      if (swap) payment.value_qar = (Math.round(d.total_qar * 100) - swap.credit) / 100;
      d.payments.push(payment);
    }
  }
  let paid = Math.round((d.trade_in_qar ?? 0) * 100),
    pending = 0,
    fees = 0;
  for (const p of d.payments) {
    const v = Math.round(p.value_qar * 100);
    if (p.status === 'pending') pending += v;
    else if (p.status === 'cleared') {
      if (p.is_fee) fees += v;
      else paid += v;
    }
  }
  requireDemo(paid + pending <= Math.round(d.total_qar * 100), 'Overpayment');
  d.paid_qar = paid / 100;
  d.fee_qar = fees / 100;
  if (action === 'deliver' || input.delivered) {
    requireDemo(!d.delivered_at && validLocation(input.deliveryLocation));
    const w = items.find((w) => w.id === d.watch_id)!;
    d.delivered_at = now;
    d.delivery_location_id = input.deliveryLocation!;
    if (d.side === 'buy') {
      w.status = 'in_stock';
      w.current_location_id = input.deliveryLocation!;
    } else {
      requireDemo(d.paid_qar >= d.total_qar || d.credit_terms?.trim(), 'Collect the balance before handover');
      w.status = 'sold';
      w.current_location_id = null;
      d.profit_qar = Number((d.total_qar - d.cost_qar! - d.fee_qar).toFixed(2));
    }
  }
  d.version++;
  requireDemo(
    Object.values(demoBalances(data)).every((n) => Number.isFinite(n) && n >= 0),
    'Insufficient demo funds',
  );
  return d.id;
}
// Every operation works on a private copy so a failed payment cannot leave partial stock or CRM records.
export function updateDemo(previous: DemoData, mutation: (draft: DemoData) => string) {
  const draft = structuredClone(previous);
  const id = mutation(draft);
  draft.revision = uid();
  return { data: draft, id };
}

export type DemoSwapInput = {
  action: 'swap';
  watchId: string;
  origin: string;
  destination: string;
  party: string;
  date: string;
  brand: string;
  model: string;
  reference: string;
  serial: string;
  outgoing: string;
  incoming: string;
  rate: string;
};
export function swapQuote(outgoing: string, incoming: string, rate: string) {
  const sale = cents(outgoing, rate),
    cost = cents(incoming, rate);
  const delta = Number((Number(outgoing) - Number(incoming)).toFixed(8));
  return {
    sale,
    cost,
    delta,
    credit: Math.min(sale, cost),
    valid:
      Number.isSafeInteger(sale) &&
      Number.isSafeInteger(cost) &&
      sale > 0 &&
      cost > 0 &&
      (delta === 0 || sale !== cost),
  };
}
function exchange(data: DemoData, input: DemoSwapInput) {
  const { watchId, origin, destination, party, date, rate, brand, model, reference, serial } = input;
  const q = swapQuote(input.outgoing, input.incoming, rate);
  requireDemo(
    q.valid && data.items.find((w) => w.id === watchId)?.current_location_id === origin,
    'Watch unavailable',
  );
  const swap = { id: uid(), credit: q.credit };
  const shared = { date, rate, party, currency: 'USDT', delivered: true };
  const leg: Leg = {
    source: 'stock',
    amount: Math.abs(q.delta).toFixed(8),
    rate,
    pending: false,
    fee: false,
    reference: '',
  };
  const sale = apply(
    data,
    {
      ...shared,
      action: 'sell',
      watchId,
      price: input.outgoing,
      location: origin,
      deliveryLocation: origin,
      legs: q.delta > 0 ? [leg] : [],
    },
    swap,
  );
  apply(
    data,
    {
      ...shared,
      action: 'buy',
      brand,
      model,
      reference,
      serial,
      price: input.incoming,
      location: destination,
      deliveryLocation: destination,
      legs: q.delta < 0 ? [leg] : [],
    },
    swap,
  );
  return sale;
}
export const postDemo = (data: DemoData, payload: object) =>
  'action' in payload && payload.action === 'swap'
    ? exchange(data, payload as DemoSwapInput)
    : apply(data, payload as Input);
