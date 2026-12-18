import type { Deal, Payment } from './watch-deals';
import type { WatchItem } from './watch-inventory';
import { reportingDay } from './watch-reports';
import { knownWatchPhoto } from './watch-photo';

type Method = 'USDT' | 'bank' | 'cash';
type City = 'Dubai' | 'Hong Kong' | 'Doha';
type Row = [
  brand: string,
  model: string,
  reference: string,
  city: City,
  paid: number,
  method: Method,
  sale?: [buyer: string, price: number, method: Method],
];
const examples: Row[] = [
  ['Rolex', 'Cosmograph Daytona', '126500LN-0001', 'Dubai', 28000, 'USDT', ['A. Noor', 118000, 'bank']],
  ['Patek Philippe', 'Aquanaut', '5167A-001', 'Hong Kong', 180000, 'bank', ['M. Zaid', 56000, 'USDT']],
  ['Cartier', 'Santos de Cartier', 'WSSA0018', 'Doha', 22000, 'cash', ['S. Ali', 26500, 'cash']],
  [
    'Omega',
    'Speedmaster Moonwatch',
    '310.30.42.50.01.002',
    'Dubai',
    5500,
    'USDT',
    ['R. Sami', 24500, 'bank'],
  ],
  ['Rolex', 'Submariner Date', '126610LN', 'Dubai', 12500, 'USDT'],
  ['Audemars Piguet', 'Royal Oak', '15500ST.OO.1220ST.01', 'Hong Kong', 139000, 'bank'],
  ['Tudor', 'Black Bay 58', 'M79030N-0001', 'Doha', 11200, 'cash'],
  ['IWC', 'Pilot’s Watch Mark XX', 'IW328201', 'Dubai', 4250, 'USDT'],
  ['Jaeger-LeCoultre', 'Reverso Classic', 'Q3858522', 'Doha', 28900, 'bank'],
  ['Breitling', 'Navitimer B01', 'AB0138211B1A1', 'Hong Kong', 19900, 'cash'],
];
export const demoBase = '/c/watches/demo';
export const isDemoPath = (path: string) => path === demoBase || path.startsWith(demoBase + '/');
export function demoRoute(path: string) {
  return path.replace(/^\/c\/watches(?=\/|$)/, demoBase);
}

// Rebuild from fixtures on every visit. No live account IDs, persistence or financial RPCs.
export function watchDemo(today = reportingDay()) {
  const opening = { USDT: 85000, bank: 450000, cash: 80000 };
  const balances = { ...opening };
  const items: WatchItem[] = [];
  const deals: Deal[] = [];
  const daysAgo = (days: number) =>
    new Date(Date.parse(today + 'T12:00:00Z') - days * 86400000).toISOString().slice(0, 10);
  const cycles = examples.map(([brand, model, reference, city, amount, method, sale], i) => {
    const id = 'demo-' + (i + 1);
    const received = daysAgo(sale ? 35 - i * 3 : [105, 76, 62, 43, 18, 8][i - 4]);
    const sold = daysAgo(Math.min(Number(today.slice(-2)) - 1, i * 4));
    const item: WatchItem = {
      id,
      brand,
      model,
      reference,
      photo_url: knownWatchPhoto(brand, model),
      serial_number: 'SAMPLE-' + (101 + i),
      category: 'new',
      condition: 'new',
      status: sale ? 'sold' : 'in_stock',
      acquisition_date: received,
      current_location_id: sale ? null : city,
      notes: null,
      provenance_source: null,
      provenance_notes: null,
      created_at: received,
    };
    items.push(item);
    function record(
      source: Method,
      price: number,
      date: string,
      party: string,
      place: City,
      cost: number | null,
    ): Deal {
      const buy = cost === null;
      const key = id + (buy ? '-buy' : '-sale');
      const rate = source === 'USDT' ? 3.65 : 1;
      const currency = source === 'USDT' ? 'USDT' : 'QAR';
      const total = Math.round(price * rate * 100) / 100;
      balances[source] += buy ? -price : price;
      const payment: Payment = {
        id: key + '-payment',
        source,
        currency,
        amount: price,
        rate,
        value_qar: total,
        is_fee: false,
        reference: key,
        status: 'cleared',
        funding_op: null,
      };
      const deal: Deal = {
        id: key,
        side: buy ? 'buy' : 'sell',
        watch_id: id,
        party,
        version: 1,
        deal_date: date,
        location_id: place,
        delivery_location_id: place,
        currency,
        price,
        total_qar: total,
        paid_qar: total,
        cost_qar: cost,
        fee_qar: 0,
        profit_qar: cost === null ? null : total - cost,
        delivered_at: date,
        credit_terms: null,
        payments: [payment],
      };
      deals.push(deal);
      return deal;
    }
    const purchase = record(
      method,
      amount,
      received,
      city === 'Dubai' ? 'Crescent Time' : city === 'Doha' ? 'Pearl Watches' : 'Harbour Watch Co.',
      city,
      null,
    );
    const order = sale ? record(sale[2], sale[1], sold, sale[0], 'Doha', purchase.total_qar) : null;
    return { item, purchase, order };
  });
  return { items, deals, cycles, opening, balances };
}
