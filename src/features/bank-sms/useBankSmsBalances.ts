import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App } from '@capacitor/app';
import { applySmsBatch, latestSmsTimestamp, loadCache, saveCache, type BankBalanceCache } from './cache';
import { upgradeSmsKey } from './links';
import { fetchBalanceSms, getSmsPermission, isSmsBalanceSupported, onSmsReceived, requestSmsPermission, setLinkedSenders } from './native';

// A bank search looks back this far for balance messages.
const DISCOVERY_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;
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
export function useBankSmsBalances(linkedSenders: string[]) {
  const supported = isSmsBalanceSupported();
  const [cache, setCache] = useState<BankBalanceCache>(() => loadCache());
  const [permission, setPermission] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('unknown');
  const [syncing, setSyncing] = useState(false);
  const [ignored, setIgnored] = useState<string[]>(() => [...new Set(readList(IGNORED_KEY).map(upgradeSmsKey))]);
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const sendersKey = useMemo(() => [...new Set(linkedSenders)].sort().join('\n'), [linkedSenders]);
  const senders = useMemo(() => (sendersKey ? sendersKey.split('\n') : []), [sendersKey]);

  const apply = useCallback((messages: Parameters<typeof applySmsBatch>[1]) => {
    const current = cacheRef.current;
    const next = applySmsBatch(current, messages);
    if (next !== current) {
      saveCache(next);
      cacheRef.current = next;
      setCache(next);
    }
  }, []);

  const sync = useCallback(async () => {
    if (!supported || !senders.length) return;
    setSyncing(true);
    try {
      const since = latestSmsTimestamp(cacheRef.current) || Date.now() - DISCOVERY_LOOKBACK_MS;
      apply(await fetchBalanceSms(since, senders));
    } catch {
      // Permission revoked or inbox unreadable: keep the cached balances.
    } finally {
      setSyncing(false);
    }
  }, [supported, senders, apply]);

  const discover = useCallback(async () => {
    if (!supported) return;
    setSyncing(true);
    try {
      apply(await fetchBalanceSms(Date.now() - DISCOVERY_LOOKBACK_MS));
      writeValue(DISCOVERED_KEY, '1');
    } catch {
      // Keep whatever was found before.
    } finally {
      setSyncing(false);
    }
  }, [supported, apply]);

  const ignore = useCallback((key: string) => {
    setIgnored((list) => {
      const next = [...new Set([...list, key])];
      writeValue(IGNORED_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const requestAccess = useCallback(async () => {
    if (!supported) return;
    const state = await requestSmsPermission();
    setPermission(state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'prompt');
    if (state === 'granted' && !readFlag(DISCOVERED_KEY)) await discover();
  }, [supported, discover]);

  const granted = permission === 'granted';

  useEffect(() => {
    if (supported && granted) void setLinkedSenders(senders);
  }, [supported, granted, senders]);

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    const handles: Array<{ remove: () => Promise<void> | void }> = [];

    (async () => {
      const state = await getSmsPermission().catch(() => 'prompt' as const);
      if (cancelled) return;
      setPermission(state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'prompt');
      if (state !== 'granted') return;
      if (!readFlag(DISCOVERED_KEY)) void discover();
      else void sync();
      const received = await onSmsReceived(() => void sync());
      const resumed = await App.addListener('resume', () => void sync());
      if (cancelled) {
        void received.remove();
        void resumed.remove();
        return;
      }
      handles.push(received, resumed);
    })();

    return () => {
      cancelled = true;
      handles.forEach((h) => void h.remove());
    };
  }, [supported, granted, sync, discover]);

  const balances = useMemo(() => Object.values(cache), [cache]);
  return { supported, permission, syncing, balances, ignored, sync, discover, ignore, requestAccess };
}
