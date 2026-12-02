// ─── Bank balance cache ───
// Latest remaining balance reported by each bank account via SMS. Only the
// parsed numbers are stored; the SMS text itself is never persisted.

import { parseBalanceSms, type ParsedBalance, type RawSms } from './parser';
import { smsLinkKey } from './links';

export interface BankBalanceEntry extends ParsedBalance {
  key: string;
  /** When the cache last wrote this entry. */
  updatedAt: number;
}

export type BankBalanceCache = Record<string, BankBalanceEntry>;

// v2: card messages are no longer cached as the bank balance; the v1 cache
// may hold a card balance as a bank's newest, so it is rebuilt from the inbox.
const STORAGE_KEY = 'bank-sms-balance-cache:v2';

/** One entry per bank and currency; the newest SMS is that bank's balance. */
export function balanceKey(p: Pick<ParsedBalance, 'sender' | 'currency'>): string {
  return smsLinkKey(p);
}

/** Newest SMS wins; an older or equal-age message never overwrites a newer one. */
export function applyBalance(cache: BankBalanceCache, parsed: ParsedBalance, now = Date.now()): BankBalanceCache {
  const key = balanceKey(parsed);
  const existing = cache[key];
  if (existing && existing.smsTimestamp >= parsed.smsTimestamp) return cache;
  return { ...cache, [key]: { ...parsed, key, updatedAt: now } };
}

export function applySmsBatch(cache: BankBalanceCache, messages: RawSms[], now = Date.now()): BankBalanceCache {
  let next = cache;
  for (const sms of messages) {
    const parsed = parseBalanceSms(sms);
    if (parsed && parsed.kind !== 'card') next = applyBalance(next, parsed, now);
  }
  return next;
}

export function latestSmsTimestamp(cache: BankBalanceCache): number {
  return Object.values(cache).reduce((max, e) => Math.max(max, e.smsTimestamp), 0);
}

export function loadCache(): BankBalanceCache {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object') return {};
    // Earlier versions kept one entry per message digits; fold them into one per bank.
    let cache: BankBalanceCache = {};
    for (const entry of Object.values(parsed) as BankBalanceEntry[]) {
      if (entry && typeof entry.sender === 'string') cache = applyBalance(cache, entry, entry.updatedAt);
    }
    return cache;
  } catch {
    return {};
  }
}

export function saveCache(cache: BankBalanceCache): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Storage can be unavailable or full; the cache is rebuilt from the inbox.
  }
}
