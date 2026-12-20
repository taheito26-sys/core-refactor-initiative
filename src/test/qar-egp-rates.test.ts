import { describe, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
import { CACHE_KEY, CACHE_TTL_MS, loadRates, midMarketProvider, quotesFromEdge, readCache, type RateProvider } from '@/lib/fx/qarEgpRates';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};
const ok: RateProvider = { name: 'test', fetch: async () => [{ id: 'mid_market', rate: 14.87, updatedAt: '2026-12-20T00:00:00Z', provider: 'test' }] };
const down: RateProvider = { name: 'down', fetch: async () => { throw new Error('offline'); } };

describe('QAR to EGP rate loading', () => {
  it('fetches, caches and serves the cache while fresh', async () => {
    const store = memory();
    const spy = vi.fn(ok.fetch);
    const first = await loadRates({ providers: [{ name: 'test', fetch: spy }], store, now: 1_000 });
    expect(first.quotes.mid_market?.rate).toBe(14.87);
    expect(first.error).toBeUndefined();
    await loadRates({ providers: [{ name: 'test', fetch: spy }], store, now: 1_000 + CACHE_TTL_MS - 1 });
    expect(spy).toHaveBeenCalledTimes(1);
    await loadRates({ providers: [{ name: 'test', fetch: spy }], store, now: 1_000 + CACHE_TTL_MS + 1 });
    expect(spy).toHaveBeenCalledTimes(2);
  });
  it('refreshes on demand even when fresh', async () => {
    const store = memory();
    const spy = vi.fn(ok.fetch);
    await loadRates({ providers: [{ name: 'test', fetch: spy }], store, now: 1 });
    await loadRates({ providers: [{ name: 'test', fetch: spy }], store, now: 2, force: true });
    expect(spy).toHaveBeenCalledTimes(2);
  });
  it('keeps the last cached quotes and reports the error when a refresh fails', async () => {
    const store = memory();
    await loadRates({ providers: [ok], store, now: 1 });
    const later = await loadRates({ providers: [down], store, now: 1 + CACHE_TTL_MS + 5 });
    expect(later.quotes.mid_market?.rate).toBe(14.87);
    expect(later.fetchedAt).toBe(1);
    expect(later.error).toContain('offline');
  });
  it('returns an empty snapshot with the error when nothing is cached', async () => {
    const result = await loadRates({ providers: [down], store: memory(), now: 5 });
    expect(result.quotes).toEqual({});
    expect(result.error).toContain('offline');
  });
  it('ignores a corrupt cache', () => {
    const store = memory();
    store.setItem(CACHE_KEY, '{not json');
    expect(readCache(store)).toBeNull();
    store.setItem(CACHE_KEY, JSON.stringify({ fetchedAt: 1, quotes: { mid_market: { rate: -3, updatedAt: 'x' } } }));
    expect(readCache(store)?.quotes.mid_market).toBeUndefined();
  });
});

describe('mid-market provider', () => {
  const answer = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status === 200, status, json: async () => body })));
  it('reads EGP per QAR and the publisher time', async () => {
    answer({ result: 'success', time_last_update_unix: 1797724951, rates: { EGP: 14.875285 } });
    const [q] = await midMarketProvider.fetch();
    expect(q).toMatchObject({ id: 'mid_market', rate: 14.875285, provider: 'open.er-api.com' });
    expect(q.updatedAt.startsWith('2026-12-20')).toBe(true);
  });
  it('rejects an implausible or failed answer', async () => {
    answer({ result: 'success', rates: { EGP: 0.07 } });
    await expect(midMarketProvider.fetch()).rejects.toThrow();
    answer({}, 500);
    await expect(midMarketProvider.fetch()).rejects.toThrow('500');
  });
});

describe('Edge Function answer', () => {
  const bank = (name: string, buy: number) => ({ name, buy, sell: buy + 1, updatedAt: '2026-12-20T09:39:00.000Z' });
  it('derives average and best bank buy, the central bank and the Doha bank', () => {
    const q = quotesFromEdge({ fetchedAt: '2026-12-20T09:40:00Z', banks: [bank('NBE', 13.72), bank('KFH', 14.81), bank('CIB', 13.8)], cbe: bank('CBE', 14.8), dohaBank: { name: 'QIIB', egpPerQarSell: 14.1 } });
    const by = Object.fromEntries(q.map((x) => [x.id, x]));
    expect(by.egypt_bank_buy.rate).toBeCloseTo((13.72 + 14.81 + 13.8) / 3, 6);
    expect(by.egypt_bank_best.rate).toBe(14.81);
    expect(by.egypt_bank_best.provider).toContain('KFH');
    expect(by.cbe_buy.rate).toBe(14.8);
    expect(by.doha_bank.rate).toBe(14.1);
    expect(by.egypt_bank_buy.breakdown).toHaveLength(3);
  });
  it('drops implausible figures and returns nothing for an empty answer', () => {
    expect(quotesFromEdge({ banks: [bank('X', 0.07)], cbe: bank('CBE', 99999) })).toEqual([]);
    expect(quotesFromEdge({})).toEqual([]);
  });
});
