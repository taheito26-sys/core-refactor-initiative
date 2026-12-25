import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clearBankSmsStorage, getLocalScopeOwner } from '@/lib/session-scope';
import { App } from '@capacitor/app';
import { applySmsBatch, latestSmsTimestamp, loadCache, saveCache, type BankBalanceCache } from './cache';
import { normalizeSender, upgradeSmsKey } from './links';
import { parseTransactionBatch, type BankTransaction } from './transactions';
import { addTransactions, loadBackfilled, loadTransactions, saveBackfilled, saveTransactions } from './transactions-cache';
import { fetchBalanceSms, getSmsPermission, isSmsBalanceSupported, onSmsReceived, requestSmsPermission, retireSmsQueue } from './native';

// A bank search looks back this far for balance messages.
const DISCOVERY_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;
const CONSENT_KEY = 'bank-sms-consent:v1';
const DISCOVERED_KEY = 'bank-sms-discovered:v1';
const IGNORED_KEY = 'bank-sms-ignored:v1';

function readFlag(key: string): boolean {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}
function readList(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
  } catch { return []; }
}
function writeValue(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}

/**
 * Bank balances from SMS. Routine syncs read only the linked banks' senders;
 * a bank search (automatic once, then on request) reads every balance message
 * so the merchant can choose which banks to link.
 */
export function useBankSmsBalances(userId: string, linkedSenders: string[]) {
  const supported = isSmsBalanceSupported();
  const [cache, setCache] = useState<BankBalanceCache>({});
  const [permission, setPermission] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('unknown');
  const [syncing, setSyncing] = useState(false);
  const [ignored, setIgnored] = useState<string[]>([]);
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const [transactions, setTransactions] = useState<BankTransaction[]>([]);
  const txRef = useRef(transactions);
  txRef.current = transactions;
  const sendersKey = useMemo(() => [...new Set(linkedSenders)].sort().join('\n'), [linkedSenders]);
  const senders = useMemo(() => (sendersKey ? sendersKey.split('\n') : []), [sendersKey]);

  // Android grants permission to the entire app. Consent is specific to this
  // account and is removed on sign-out, account changes and permission loss.
  const active = useRef(false);
  const accessCheck = useRef(0);
  const authorized = useCallback(() => {
    if (!active.current || getLocalScopeOwner() !== userId) return false;
    try { return localStorage.getItem(CONSENT_KEY) === userId; } catch { return false; }
  }, [userId]);

  const apply = useCallback((messages: Parameters<typeof applySmsBatch>[1]) => {
    const current = cacheRef.current;
    const next = applySmsBatch(current, messages);
    if (next !== current) {
      saveCache(next);
      cacheRef.current = next;
      setCache(next);
    }
  }, []);

  // Only linked banks' movements are kept; a bank search reads every sender but stores no transactions.
  const applyTransactions = useCallback((messages: Parameters<typeof applySmsBatch>[1], allowed: string[]) => {
    const keep = new Set(allowed.map(normalizeSender));
    const parsed = parseTransactionBatch(messages).filter((t) => keep.has(normalizeSender(t.sender)));
    const next = addTransactions(txRef.current, parsed);
    if (next !== txRef.current) {
      saveTransactions(next);
      txRef.current = next;
      setTransactions(next);
    }
  }, []);

  const sync = useCallback(async () => {
    if (!authorized() || !senders.length) return;
    setSyncing(true);
    try {
      const balanceSince = latestSmsTimestamp(cacheRef.current) || Date.now() - DISCOVERY_LOOKBACK_MS;
      // A bank read for the first time brings its whole recent history; after that only what is new.
      const done = new Set(loadBackfilled().map(normalizeSender));
      const fresh = senders.some((s) => !done.has(normalizeSender(s)));
      const latestTx = txRef.current.reduce((max, t) => Math.max(max, t.timestamp), 0);
      const since = fresh ? Date.now() - DISCOVERY_LOOKBACK_MS : Math.min(balanceSince, latestTx || balanceSince);
      const messages = await fetchBalanceSms(since, senders);
      if (!authorized()) return;
      apply(messages);
      applyTransactions(messages, senders);
      if (fresh) saveBackfilled([...loadBackfilled(), ...senders.map(normalizeSender)]);
    } catch {
      // Permission revoked or inbox unreadable: keep the cached balances.
    } finally {
      setSyncing(false);
    }
  }, [authorized, senders, apply, applyTransactions]);

  const discover = useCallback(async () => {
    if (!authorized()) return;
    setSyncing(true);
    try {
      const messages = await fetchBalanceSms(Date.now() - DISCOVERY_LOOKBACK_MS);
      if (!authorized()) return;
      apply(messages);
      writeValue(DISCOVERED_KEY, '1');
    } catch {
      // Keep whatever was found before.
    } finally {
      setSyncing(false);
    }
  }, [authorized, apply]);

  const ignore = useCallback((key: string) => {
    setIgnored((list) => {
      const next = [...new Set([...list, key])];
      writeValue(IGNORED_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const checkAccess = useCallback(async (request = false) => {
    if (!active.current || getLocalScopeOwner() !== userId) return;
    const check = ++accessCheck.current;
    const state = await (request ? requestSmsPermission() : getSmsPermission()).catch(() => 'prompt' as const);
    if (check !== accessCheck.current || !active.current || getLocalScopeOwner() !== userId) return;
    if (request && state === 'granted') writeValue(CONSENT_KEY, userId);
    if (state !== 'granted' || !authorized()) {
      clearBankSmsStorage();
      cacheRef.current = {};
      txRef.current = [];
      setCache(cacheRef.current);
      setTransactions(txRef.current);
      setIgnored([]);
      setPermission(state === 'denied' ? 'denied' : 'prompt');
      return;
    }
    cacheRef.current = loadCache();
    txRef.current = loadTransactions();
    setCache(cacheRef.current);
    setTransactions(txRef.current);
    setIgnored([...new Set(readList(IGNORED_KEY).map(upgradeSmsKey))]);
    setPermission('granted');
    if (!readFlag(DISCOVERED_KEY)) await discover();
    await sync();
  }, [userId, authorized, discover, sync]);

  const requestAccess = useCallback(() => checkAccess(true), [checkAccess]);

  useEffect(() => {
    if (!supported) return;
    active.current = true;
    void retireSmsQueue();
    void checkAccess();
    const handles = [
      onSmsReceived(() => { if (authorized()) void sync(); }),
      App.addListener('resume', () => void checkAccess()),
    ];
    return () => {
      active.current = false;
      accessCheck.current++;
      for (const handle of handles) void handle.then(h => h.remove()).catch(() => {});
    };
  }, [supported, authorized, checkAccess, sync]);

  const balances = useMemo(() => Object.values(cache), [cache]);
  return { supported, permission, syncing, balances, transactions, ignored, sync, discover, ignore, requestAccess };
}
