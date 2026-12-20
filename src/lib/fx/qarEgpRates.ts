// ─── QAR to EGP market rates ───
// Every rate here is EGP per 1 QAR. A provider returns whichever sources it can supply live; sources no
// provider supplies stay absent, and callers must say so rather than invent a figure.
//
// Connected:
// - mid-market reference: open.er-api.com, free and CORS-enabled, read straight from the browser.
// - Egyptian banks (average and best buy) and the Central Bank of Egypt: ta3weem.com, read by the
//   qar-egp-rates Edge Function because that site sends no CORS headers.
// - Doha bank: QIIB's public rate page, through the same Edge Function.
// Entered by the merchant: Doha exchange houses. No exchange house publishes a rate feed, so the advisor keeps
// the quotes the merchant types in (see houseQuotes in the advisor) rather than inventing any.

import { supabase } from '@/integrations/supabase/client';
import { isPositive, type SourceId } from './sellingRate';

export type RateQuote = {
  id: SourceId;
  /** EGP per 1 QAR. */
  rate: number;
  /** When the publisher last updated the figure. */
  updatedAt: string;
  provider: string;
  /** Per-bank or per-house figures behind an average or a best. */
  breakdown?: { name: string; rate: number }[];
};

export type RateSnapshot = {
  quotes: Partial<Record<SourceId, RateQuote>>;
  /** When this device last fetched. */
  fetchedAt: number;
  /** Set when the latest refresh failed and the quotes are from an earlier fetch. */
  error?: string;
};

export type RateProvider = {
  name: string;
  fetch: (signal?: AbortSignal) => Promise<RateQuote[]>;
};

export const CACHE_KEY = 'raseed_qar_egp_rates_v1';
export const CACHE_TTL_MS = 45 * 60 * 1000;

export const midMarketProvider: RateProvider = {
  name: 'open.er-api.com',
  async fetch(signal) {
    const res = await fetch('https://open.er-api.com/v6/latest/QAR', { signal });
    if (!res.ok) throw new Error(`Rate service answered ${res.status}`);
    const body = await res.json();
    const rate = body?.rates?.EGP;
    if (body?.result !== 'success' || !isPositive(rate) || rate < 1 || rate > 100) throw new Error('Rate service returned no usable QAR to EGP rate');
    const stamp = typeof body.time_last_update_unix === 'number' ? new Date(body.time_last_update_unix * 1000) : new Date();
    return [{ id: 'mid_market', rate, updatedAt: stamp.toISOString(), provider: 'open.er-api.com' }];
  },
};

type EdgeBank = { name: string; buy: number; sell: number; updatedAt: string | null };
type EdgeAnswer = {
  fetchedAt?: string;
  banks?: EdgeBank[];
  cbe?: EdgeBank | null;
  dohaBank?: { name: string; egpPerQarSell: number } | null;
  errors?: string[];
};

const sane = (n: unknown): n is number => isPositive(n) && n > 5 && n < 40;

/** Turns the Edge Function's answer into quotes. Exported so it can be tested without a network. */
export function quotesFromEdge(answer: EdgeAnswer, now = new Date().toISOString()): RateQuote[] {
  const stamp = answer.fetchedAt ?? now;
  const quotes: RateQuote[] = [];
  const banks = (answer.banks ?? []).filter((b) => b && sane(b.buy));
  if (banks.length) {
    const newest = banks.map((b) => b.updatedAt).filter((s): s is string => !!s).sort().pop() ?? stamp;
    const best = banks.reduce((a, b) => (b.buy > a.buy ? b : a));
    const breakdown = banks.map((b) => ({ name: b.name, rate: b.buy }));
    quotes.push({ id: 'egypt_bank_buy', rate: banks.reduce((s, b) => s + b.buy, 0) / banks.length, updatedAt: newest, provider: 'ta3weem.com', breakdown });
    quotes.push({ id: 'egypt_bank_best', rate: best.buy, updatedAt: newest, provider: 'ta3weem.com · ' + best.name, breakdown });
  }
  if (answer.cbe && sane(answer.cbe.buy)) quotes.push({ id: 'cbe_buy', rate: answer.cbe.buy, updatedAt: answer.cbe.updatedAt ?? stamp, provider: 'ta3weem.com' });
  if (answer.dohaBank && sane(answer.dohaBank.egpPerQarSell)) quotes.push({ id: 'doha_bank', rate: answer.dohaBank.egpPerQarSell, updatedAt: stamp, provider: answer.dohaBank.name + ' (qiib.com.qa)' });
  return quotes;
}

export const edgeProvider: RateProvider = {
  name: 'qar-egp-rates',
  async fetch() {
    const { data, error } = await supabase.functions.invoke('qar-egp-rates');
    if (error) throw new Error(error.message || 'Rate function failed');
    const quotes = quotesFromEdge((data ?? {}) as EdgeAnswer);
    if (!quotes.length) throw new Error(((data as EdgeAnswer | null)?.errors ?? []).join('; ') || 'No bank rates found');
    return quotes;
  },
};

export const PROVIDERS: RateProvider[] = [midMarketProvider, edgeProvider];


type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function readCache(store: Store | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): RateSnapshot | null {
  try {
    const parsed = JSON.parse(store?.getItem(CACHE_KEY) ?? 'null');
    if (!parsed || typeof parsed.fetchedAt !== 'number' || typeof parsed.quotes !== 'object') return null;
    const quotes: RateSnapshot['quotes'] = {};
    for (const [id, q] of Object.entries(parsed.quotes as Record<string, RateQuote>)) {
      if (q && isPositive(q.rate) && typeof q.updatedAt === 'string') quotes[id as SourceId] = q;
    }
    return { quotes, fetchedAt: parsed.fetchedAt };
  } catch {
    return null;
  }
}

export const isFresh = (snapshot: RateSnapshot | null, now = Date.now()) => !!snapshot && now - snapshot.fetchedAt < CACHE_TTL_MS;

/**
 * Returns cached quotes while they are fresh, otherwise fetches. A failed fetch never throws: it returns the
 * last cached quotes with `error` set, or an empty snapshot with `error` when there is nothing cached.
 */
export async function loadRates(options: { force?: boolean; providers?: RateProvider[]; store?: Store; now?: number; signal?: AbortSignal } = {}): Promise<RateSnapshot> {
  const { force = false, providers = PROVIDERS, now = Date.now(), signal } = options;
  const store = options.store ?? (typeof localStorage === 'undefined' ? undefined : localStorage);
  const cached = readCache(store);
  if (!force && cached && isFresh(cached, now)) return cached;

  const quotes: RateSnapshot['quotes'] = { ...(cached?.quotes ?? {}) };
  const errors: string[] = [];
  let got = 0;
  await Promise.all(
    providers.map(async (provider) => {
      try {
        for (const q of await provider.fetch(signal)) {
          quotes[q.id] = q;
          got += 1;
        }
      } catch (e) {
        errors.push(`${provider.name}: ${e instanceof Error ? e.message : 'failed'}`);
      }
    }),
  );
  if (got === 0) return { quotes, fetchedAt: cached?.fetchedAt ?? 0, error: errors.join('; ') || 'No rate source answered' };
  const snapshot: RateSnapshot = { quotes, fetchedAt: now, ...(errors.length ? { error: errors.join('; ') } : {}) };
  try {
    store?.setItem(CACHE_KEY, JSON.stringify({ quotes, fetchedAt: now }));
  } catch {
    // Storage full or blocked: the quotes still work for this session.
  }
  return snapshot;
}
