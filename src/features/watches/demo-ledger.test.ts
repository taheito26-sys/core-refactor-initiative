import { expect, it } from 'vitest';
import { changeDirectory, demoBalances, initialDemo, postDemo, updateDemo } from './demo-ledger';
import { stockRows } from './watch-directory';
import { watchPerformance } from './watch-dashboard';
import { reportingDay } from './watch-reports';

const leg = (source: string, amount: string, pending = false) => ({
  source,
  amount,
  pending,
  rate: source === 'stock' ? '3.65' : '1',
  reference: 'SIM',
  fee: false,
});
const buy = {
  action: 'buy',
  brand: 'Example',
  model: 'Summer',
  serial: 'Sample123',
  party: 'Demo supplier',
  currency: 'USDT',
  price: '40000',
  rate: '3.65',
  date: reportingDay(),
  location: 'Doha',
  delivered: true,
  deliveryLocation: 'Doha',
  legs: [leg('stock', '40000')],
};
it('links a purchase and a pending sale to the directory, custody, profit and cleared balances', () => {
  const data = initialDemo();
  const supplier = changeDirectory(data, { entry: { name: buy.party, kind: 'supplier' } });
  const customer = changeDirectory(data, { entry: { name: 'Buyer', kind: 'customer' } });
  const location = changeDirectory(data, { entry: { name: 'New store', city: 'Doha', kind: 'location' } });
  const purchase = postDemo(data, { ...buy, contactId: supplier });
  const watchId = data.items[0].id;
  expect(data.directory.links[purchase]).toBe(supplier);
  expect(demoBalances(data)).toEqual({ USDT: 50750, bank: 244600, cash: 53400 });
  postDemo(data, { action: 'move', watchId, location });
  expect(stockRows(data.items, data.deals)[0].site).toBe(location);
  const sale = postDemo(data, {
    action: 'sell',
    watchId,
    location,
    contactId: customer,
    party: 'Buyer',
    currency: 'QAR',
    price: '165000',
    rate: '1',
    date: reportingDay(),
    legs: [leg('cash', '15000'), leg('bank', '150000', true)],
  });
  expect(data.directory.links[sale]).toBe(customer);
  const order = data.deals[0];
  expect(order.profit_qar).toBeNull();
  expect(demoBalances(data)).toEqual({ USDT: 50750, bank: 244600, cash: 68400 });
  expect(stockRows(data.items, data.deals)[0].reserved).toBe(true);
  postDemo(data, { action: 'clear', dealId: sale, version: order.version, payment: order.payments[1].id });
  postDemo(data, { action: 'deliver', dealId: sale, version: order.version, deliveryLocation: location });
  expect(stockRows(data.items, data.deals)).toHaveLength(6);
  expect(demoBalances(data)).toEqual({ USDT: 50750, bank: 394600, cash: 68400 });
  expect(watchPerformance(data.deals, reportingDay().slice(0, 7)).period).toMatchObject({
    sold: 5,
    profit: 6812500,
  });
});
it('rejects overdrafts atomically and prevents duplicate inventory', () => {
  const data = initialDemo();
  expect(() =>
    updateDemo(data, (d) => postDemo(d, { ...buy, price: '100000', legs: [leg('stock', '100000')] })),
  ).toThrow('Insufficient demo funds');
  expect(data.items).toHaveLength(10);
  expect(demoBalances(data).USDT).toBe(90750);
  const next = updateDemo(data, (d) => postDemo(d, buy)).data;
  expect(() => updateDemo(next, (d) => postDemo(d, buy))).toThrow('Duplicate');
  expect(data.directory.contacts.some((c) => c.name === buy.party)).toBe(false);
});

const swap = {
  action: 'swap',
  watchId: 'demo-5',
  origin: 'Dubai',
  destination: 'Doha',
  party: 'Atlas Watches',
  date: reportingDay(),
  brand: 'Rolex',
  model: 'GMT-Master II',
  serial: 'DEMO-GMT',
  reference: '126710BLNR',
  outgoing: '14000',
  incoming: '16000',
  rate: '3.65',
};
it.each([
  ['16000', 88750],
  ['14000', 90750],
  ['12000', 92750],
] as const)('settles only the difference on a %s USDT swap', (incoming, balance) => {
  const before = initialDemo();
  const { data, id } = updateDemo(before, (d) => postDemo(d, { ...swap, incoming }));
  const [purchase, sale] = data.deals;
  expect(sale).toMatchObject({
    id,
    side: 'sell',
    location_id: 'Dubai',
    total_qar: 51100,
    paid_qar: 51100,
    cost_qar: 45625,
    profit_qar: 5475,
    exchange_mode: 'swap',
  });
  expect(purchase).toMatchObject({
    side: 'buy',
    exchange_id: sale.exchange_id,
    location_id: 'Doha',
    paid_qar: Number(incoming) * 3.65,
    total_qar: Number(incoming) * 3.65,
  });
  expect([...purchase.payments, ...sale.payments]).toHaveLength(incoming === '14000' ? 0 : 1);
  expect(demoBalances(data)).toEqual({ ...demoBalances(before), USDT: balance });
  const rows = stockRows(data.items, data.deals);
  expect(rows).toHaveLength(6);
  expect(rows.some((r) => r.item.id === 'demo-5')).toBe(false);
  expect(rows[0]).toMatchObject({ site: 'Doha', item: { model: swap.model }, cost: purchase.total_qar });
  expect(watchPerformance(data.deals, reportingDay().slice(0, 7))).toMatchObject({
    period: { sold: 5, profit: 5460000, revenue: 42450000 },
    payable: 0,
    outstanding: 0,
  });
  for (const d of [sale, purchase]) expect(data.directory.links[d.id]).toBeTruthy();
  expect(() => updateDemo(data, (d) => postDemo(d, swap))).toThrow();
});
it('keeps the outgoing watch and balances intact if either side fails', () => {
  const data = initialDemo();
  for (const patch of [
    { incoming: '200000' },
    { serial: 'SAMPLE-101' },
    { origin: 'Doha' },
    { destination: 'missing' },
  ]) {
    expect(() => updateDemo(data, (d) => postDemo(d, { ...swap, ...patch }))).toThrow();
    expect(data.items.find((w) => w.id === swap.watchId)?.status).toBe('in_stock');
    expect(data.deals).toHaveLength(14);
    expect(demoBalances(data).USDT).toBe(90750);
  }
});
