// ─── Bank transactions cache ───
// Parsed bank transactions live on this device only (localStorage), never in the
// cloud. Each entry keeps the SMS text so its details can be shown; clearing the
// app's data removes them, and they are rebuilt from the inbox.

import { mergeTransactions, reparseTransactions, type BankTransaction } from './transactions';

// v2 intentionally rebuilds old rows from the inbox. v1 could retain a stale
// combined DukhanBank amount and never revisit it after the parser changed.
const TX_KEY = 'bank-sms-tx-cache:v2';
const BACKFILL_KEY = 'bank-sms-tx-backfilled:v2';

export function loadTransactions(): BankTransaction[] {
  try {
    const value = JSON.parse(localStorage.getItem(TX_KEY) || '[]');
    if (!Array.isArray(value)) return [];
    const cached = value.filter((t) => t && typeof t.id === 'string' && Number.isFinite(t.amount));
    const refreshed = mergeTransactions([], reparseTransactions(cached));
    localStorage.setItem(TX_KEY, JSON.stringify(refreshed));
    return refreshed;
  } catch {
    return [];
  }
}

export function saveTransactions(list: BankTransaction[]): void {
  try {
    localStorage.setItem(TX_KEY, JSON.stringify(list));
  } catch {
    // Storage full or unavailable: the list is rebuilt from the inbox next time.
  }
}

export const addTransactions = mergeTransactions;

/** Banks whose message history has already been read once. */
export function loadBackfilled(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(BACKFILL_KEY) || '[]');
    return Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function saveBackfilled(senders: string[]): void {
  try {
    localStorage.setItem(BACKFILL_KEY, JSON.stringify([...new Set(senders)]));
  } catch {
    // Not critical: the history is simply read again.
  }
}
