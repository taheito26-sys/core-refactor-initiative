import { toast } from 'sonner';
import { assertSavedOrderBuyers } from '@/features/orders/utils/order-buyer';
// React hook that provides tracker state with cross-device cloud sync
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { computeFIFO, type TrackerState, type DerivedState } from './tracker-helpers';
import { createEmptyState, buildStateFrom } from './tracker-state';
import { saveTrackerState, saveTrackerStateNow, loadTrackerStateFromCloud } from './tracker-sync';
import { isTrackerDataCleared, liftTrackerClearBarrier, clearTrackerClearGuard } from './tracker-backup';
import { useAuth } from '@/features/auth/auth-context';
import { saveCashToCloud, loadCashFromCloud } from './cash-sync';
import { triggerVaultBackup } from './vault-auto-trigger';
import { supabase } from '@/integrations/supabase/client';

function diffTrackerReason(prev: TrackerState, next: TrackerState): string {
  const parts: string[] = [];
  const pair = (key: keyof TrackerState, singular: string) => {
    const p = (prev[key] as unknown[] | undefined)?.length ?? 0;
    const n = (next[key] as unknown[] | undefined)?.length ?? 0;
    if (n > p) parts.push(`${singular} added`);
    else if (n < p) parts.push(`${singular} removed`);
  };
  pair('batches', 'batch');
  pair('trades', 'trade');
  pair('customers', 'customer');
  pair('suppliers', 'supplier');
  pair('usdtTransfers', 'USDT borrow/lend');
  pair('cashAccounts', 'cash account');
  pair('cashLedger', 'cash entry');
  if (parts.length === 0) {
    // Same counts — likely edit/settings/cash balance change
    if ((prev.cashQAR ?? 0) !== (next.cashQAR ?? 0)) return 'cash balance updated';
    return 'settings updated';
  }
  return parts.join(', ');
}

interface UseTrackerOptions {
  lowStockThreshold?: number;
  priceAlertThreshold?: number;
  range?: string;
  currency?: 'QAR' | 'EGP' | 'USDT';
  disableCloudSync?: boolean;
  /** When provided (admin view), skip cloud sync and use this state directly */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  preloadedState?: any;
  /**
   * Pass true ONLY from the page that is the actual source of truth for
   * cash state (Cash Management / CashPage). Every other page's saves ride
   * cashAccounts/cashLedger along incidentally (they're part of TrackerState)
   * without meaning to manage cash — letting them reconcile-delete cloud
   * cash rows means a stale tab can wipe real data the moment it saves
   * anything. See the `reconcile` param on saveCashToCloud for the full story.
   */
  isCashAuthority?: boolean;
}

export function useTrackerState(options: UseTrackerOptions = {}) {
  const { isAuthenticated } = useAuth();
  const [cloudLoaded, setCloudLoaded] = useState(options.disableCloudSync ? true : false);
  const adminMode = Boolean(options.disableCloudSync);

  const initial = useMemo(() => {
    const base = {
      lowStockThreshold: options.lowStockThreshold,
      priceAlertThreshold: options.priceAlertThreshold,
      range: options.range,
      currency: options.currency,
    };

    if (adminMode) {
      return options.preloadedState
        ? buildStateFrom(options.preloadedState, base)
        : buildStateFrom(null, base);
    }

    return createEmptyState(base);
  }, [adminMode, options.preloadedState, options.lowStockThreshold, options.priceAlertThreshold, options.range, options.currency]);

  const [state, setState] = useState<TrackerState>(initial.state);
  const [derived, setDerived] = useState<DerivedState>(initial.derived);
  const stateRef = useRef(state);
  const cloudLoadedRef = useRef(cloudLoaded);
  cloudLoadedRef.current = cloudLoaded;
  const commitRef = useRef<(next: TrackerState) => Promise<void>>(async () => undefined);
  const activeTrackerCommits = useRef(0);
  const mutationRevision = useRef(0);
  const cashSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cashCommitInFlightUntilRef = useRef<number>(0);
  const clearedAccountIds = useRef<Set<string>>(new Set());
  const clearedStateLoadedRef = useRef(false);
  const prepareTrackerWrite = useCallback(() => {
    if (!isTrackerDataCleared()) return;
    if (!clearedStateLoadedRef.current) throw new Error('Reload the cleared tracker before adding new data.');
    liftTrackerClearBarrier();
    clearTrackerClearGuard();
    clearedStateLoadedRef.current = false;
  }, []);


  /**
   * Waits out the first cloud sync and any save already running, then lays a change made against `base` onto
   * the newest state key by key, so a change made during a sync is applied instead of refused and never
   * overwrites what the sync or the other save wrote. Only a clash on the same key is refused.
   */
  const settleAfterSync = useCallback(async (base: TrackerState, next: TrackerState): Promise<TrackerState> => {
    const deadline = Date.now() + 30000;
    while ((activeTrackerCommits.current > 0 || !cloudLoadedRef.current || navigator.onLine === false) && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 200));
    if (activeTrackerCommits.current > 0 || !cloudLoadedRef.current || navigator.onLine === false)
      throw new Error('Could not sync with the server. Check the connection and repeat the change.');
    const latest = stateRef.current;
    if (latest === base) return next;
    const keys = (Object.keys(next) as (keyof TrackerState)[]).filter(k => next[k] !== base[k]);
    if (keys.some(k => latest[k] !== base[k])) throw new Error('Tracker updated while saving. Please repeat the change.');
    const merged = { ...latest } as Record<string, unknown>;
    for (const k of keys) merged[k] = next[k];
    return merged as TrackerState;
  }, []);

  /**
   * Commit-first variant: writes to the DB synchronously (tracker_snapshots
   * + cash tables) and only updates React/localStorage state AFTER the
   * server acknowledges. Throws on failure so the caller can abort its
   * success toast and surface the error instead.
   *
   * Use this for merchant-facing mutations (add stock, add cash, record
   * trade) where "done" must mean "durable on the server," not "saved
   * locally and maybe uploaded later."
   */
  const applyStateAndCommit = useCallback(async (next: TrackerState, selection: { restoreBuyerIds?: string[] } = {}): Promise<void> => {
    if (selection.restoreBuyerIds?.length) {
      next = { ...next, deletedCustomerIds: (next.deletedCustomerIds ?? []).filter(id => !selection.restoreBuyerIds!.includes(id)) };
    }
    assertSavedOrderBuyers(stateRef.current, next);
    if (adminMode || options.preloadedState) {
      setState(next);
      stateRef.current = next;
      setDerived(computeFIFO(next.batches, next.trades, next.usdtTransfers));
      return;
    }
    if (stateRef.current.watchFundingCursor != null) {
      if (activeTrackerCommits.current || !cloudLoadedRef.current || navigator.onLine === false) {
        next = await settleAfterSync(stateRef.current, next);
      }
      const ids = new Set(next.cashLedger?.map(e => e.id));
      if (stateRef.current.cashLedger?.some(e => !ids.has(e.id))) {
        throw new Error('Use an offsetting entry to correct enrolled cash movements.');
      }
    }
    mutationRevision.current += 1;
    const startingAfterClear = isTrackerDataCleared();
    prepareTrackerWrite();
    const prev = stateRef.current;

    // Mark in-flight BEFORE either write starts — each write's own
    // postgres_changes event can fire refreshFromCloud while the *other*
    // write is still pending, and reading cloud in that window would pull
    // a stale snapshot/ledger and revert what this commit is adding.
    activeTrackerCommits.current += 1;
    cashCommitInFlightUntilRef.current = Date.now() + 8000;
    try {
      // Write to DB FIRST — if this throws, React state is not mutated.
      await saveTrackerStateNow(next, selection);
      if (startingAfterClear && !await loadCashFromCloud()) throw new Error('Could not reload cash after clearing.');
      // Reconcile (including empty, so deletes propagate) only for the
      // cash-authoritative instance — see saveCashToCloud's `reconcile` doc.
      const cashChanged = startingAfterClear || options.isCashAuthority
        || JSON.stringify(prev.cashAccounts ?? []) !== JSON.stringify(next.cashAccounts ?? [])
        || JSON.stringify(prev.cashLedger ?? []) !== JSON.stringify(next.cashLedger ?? []);
      if (cashChanged) await saveCashToCloud(next.cashAccounts ?? [], next.cashLedger ?? [], options.isCashAuthority ?? false);
    } finally {
      activeTrackerCommits.current -= 1;
      cashCommitInFlightUntilRef.current = 0;
    }

    // Server acknowledged — now update UI.
    setState(next);
    stateRef.current = next;
    setDerived(computeFIFO(next.batches, next.trades, next.usdtTransfers));
    triggerVaultBackup(diffTrackerReason(prev, next));
  }, [adminMode, options.preloadedState, options.isCashAuthority, prepareTrackerWrite, settleAfterSync]);
  commitRef.current = (next) => applyStateAndCommit(next);

  const applyState = useCallback((next: TrackerState) => {
    assertSavedOrderBuyers(stateRef.current, next);
    // In admin preloaded mode, don't persist
    if (adminMode || options.preloadedState) {
      setState(next);
      stateRef.current = next;
      setDerived(computeFIFO(next.batches, next.trades, next.usdtTransfers));
      return;
    }
    // In the pilot a separate cash debounce could beat the stock commit.
    if (stateRef.current.watchFundingCursor != null) {
      const base = stateRef.current;
      const run = async () => {
        if (activeTrackerCommits.current === 0 && cloudLoadedRef.current && navigator.onLine !== false) return commitRef.current(next);
        await commitRef.current(await settleAfterSync(base, next));
      };
      void run().catch(error => toast.error(error.message || 'Reload balances before saving.'));
      return;
    }
    mutationRevision.current += 1;
    const startingAfterClear = isTrackerDataCleared();
    prepareTrackerWrite();
    const prev = stateRef.current;
    setState(next);
    stateRef.current = next;
    setDerived(computeFIFO(next.batches, next.trades, next.usdtTransfers));
    // saveTrackerState debounces its cloud write ~2s and the cash save below
    // debounces ~500ms — a realtime event from the faster cash write can
    // trigger refreshFromCloud while the snapshot write is still pending,
    // reading a stale snapshot and reverting what this call just added
    // (e.g. a new order/loan). Hold refreshFromCloud off until both should
    // have landed.
    cashCommitInFlightUntilRef.current = Date.now() + 3000;
    saveTrackerState(next);
    triggerVaultBackup(diffTrackerReason(prev, next));
    // Always sync to dedicated cash tables — including empty arrays, so a
    // "clear all cash" propagates the deletes (full reconcile) to the cloud.
    if (cashSaveTimer.current) clearTimeout(cashSaveTimer.current);
    cashSaveTimer.current = setTimeout(() => {
      // Deliberately NOT clearing cashCommitInFlightUntilRef here on
      // completion: the debounced snapshot write above (saveTrackerState,
      // ~2s) is a separate timer that can still be pending when this
      // (usually faster) cash write finishes. Clearing the guard early let
      // a realtime-triggered refreshFromCloud race ahead of the snapshot
      // write and revert an edit that hadn't landed yet (e.g. a corrected
      // loaned order's amount reverting back to its old value). The guard
      // set above already expires on its own after 3s, which covers both writes.
      void (async () => {
        if (startingAfterClear && !await loadCashFromCloud()) throw new Error('Could not reload cash after clearing.');
        await saveCashToCloud(next.cashAccounts ?? [], next.cashLedger ?? [], options.isCashAuthority ?? false);
      })().catch(err => console.error('[useTrackerState] saveCashToCloud failed:', err));
    }, 500);
  }, [adminMode, options.preloadedState, options.isCashAuthority, prepareTrackerWrite, applyStateAndCommit]);

  // Handle preloaded state (admin view)
  useEffect(() => {
    if (!adminMode && !options.preloadedState) return;
    const ps = options.preloadedState;
    const rebuilt = buildStateFrom(ps, {
      lowStockThreshold: options.lowStockThreshold,
      priceAlertThreshold: options.priceAlertThreshold,
      range: options.range,
      currency: options.currency,
    });
    setState(rebuilt.state);
    stateRef.current = rebuilt.state;
    setDerived(rebuilt.derived);
    setCloudLoaded(true);
  }, [adminMode, options.preloadedState, options.lowStockThreshold, options.priceAlertThreshold, options.range, options.currency]);

  // Pulls the latest merchant-wide state from cloud and merges into React
  // state. Used both on initial mount and on realtime postgres_changes events
  // so desktop mutations appear on mobile (and vice versa) without reload.
  const refreshFromCloud = useCallback(async () => {
    // A DB-first commit (applyStateAndCommit) is currently mid-flight: it
    // writes tracker_snapshots and the cash tables sequentially, and each
    // write's own postgres_changes event can trigger this refresh before
    // the *other* write has landed. Reading cloud in that window can pull
    // a still-stale snapshot or ledger and silently revert whatever the
    // in-flight commit just added (e.g. a new loan or repayment). Skip —
    // the commit will call setState itself once both writes finish.
    if (activeTrackerCommits.current || cashCommitInFlightUntilRef.current > Date.now()) return;
    const revision = mutationRevision.current;
    try {
      const cloudSnapshot = await loadTrackerStateFromCloud();
      if (activeTrackerCommits.current || revision !== mutationRevision.current) return;
      const cloudState = cloudSnapshot?.state;
      if (cloudSnapshot && isTrackerDataCleared()) clearedStateLoadedRef.current = true;
      if (cloudState) {
        // Cloud is AUTHORITATIVE for snapshot collections (batches, trades,
        // customers, suppliers). Do NOT union-merge with stateRef.current —
        // a union can never represent "deleted on the other device", so a
        // remote delete would be silently undone by this device's stale
        // in-memory copy. Trust cloud; preserve only the in-memory cash
        // arrays (the cash-tables load below replaces them).
        const authoritative: Partial<TrackerState> = {
          ...cloudState,
          cashAccounts: stateRef.current.cashAccounts ?? [],
          cashLedger: stateRef.current.cashLedger ?? [],
        };
        const rebuilt = buildStateFrom(authoritative, {
          lowStockThreshold: options.lowStockThreshold,
          priceAlertThreshold: options.priceAlertThreshold,
          range: options.range,
          currency: options.currency,
        });
        setState(rebuilt.state);
        stateRef.current = rebuilt.state;
        setDerived(rebuilt.derived);
        saveTrackerState(rebuilt.state);
      }
      // Dedicated cash tables are AUTHORITATIVE. Always apply the result —
      // even when both arrays are empty — so a clear on one device propagates.
      const cashData = await loadCashFromCloud();
      if (activeTrackerCommits.current || revision !== mutationRevision.current) return;
      if (cashData) {
        // Race guard: tracker_snapshots realtime can trigger refreshFromCloud
        // before saveCashToCloud completes. In that window, cloud cash tables
        // may still be empty and would incorrectly wipe the local cash UI.
        // If local has data and cloud returns empty, keep local until the next refresh.
        const localHasCash =
          (stateRef.current.cashAccounts?.length ?? 0) > 0 ||
          (stateRef.current.cashLedger?.length ?? 0) > 0;
        const cloudEmpty =
          (cashData.accounts?.length ?? 0) === 0 &&
          (cashData.ledger?.length ?? 0) === 0;
        const inFlight = cashCommitInFlightUntilRef.current > Date.now();
        if (inFlight && localHasCash && cloudEmpty) {
          return;
        }
        setState(prev => {
          const next = {
            ...prev,
            cashAccounts: cashData.accounts,
            cashLedger: cashData.ledger,
          };
          stateRef.current = next;
          // Persist to localStorage so the next page load starts with
          // correct cash data instead of stale/empty arrays.
          saveTrackerState(next);
          return next;
        });
      }
    } catch (err) {
      console.error('[useTrackerState] refreshFromCloud failed:', err);
    }
  }, [options.lowStockThreshold, options.priceAlertThreshold, options.range, options.currency]);

  // Realtime: when tracker_snapshots / cash_accounts / cash_ledger change for
  // this user, re-fetch and re-merge so another device's writes appear
  // live without a page refresh. Debounced 500ms to coalesce bursts.
  useEffect(() => {
    if (adminMode || options.preloadedState) return;
    if (!isAuthenticated) return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => { void refreshFromCloud(); }, 500);
    };

    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled || !user) return;

      // Resolve all merchant team member user_ids BEFORE creating the channel.
      // Supabase Realtime silently ignores any .on() registered after .subscribe(),
      // so every watched user_id must be wired in before the single subscribe() call.
      const watchIds: string[] = [user.id];
      try {
        const { data: ownProfile } = await supabase
          .from('merchant_profiles')
          .select('merchant_id')
          .eq('user_id', user.id)
          .maybeSingle();
        const mid = (ownProfile as { merchant_id?: string } | null)?.merchant_id;
        if (mid) {
          const { data: members } = await supabase
            .from('merchant_profiles')
            .select('user_id')
            .eq('merchant_id', mid);
          for (const m of (members || []) as { user_id?: string }[]) {
            if (m.user_id && m.user_id !== user.id) watchIds.push(m.user_id);
          }
        }
      } catch (err) {
        console.error('[useTrackerState] failed to resolve merchant members for realtime:', err);
      }

      if (cancelled) return;

      let ch = supabase.channel(`tracker-state-sync-${user.id}`);
      for (const id of watchIds) {
        ch = ch
          .on('postgres_changes', { event: '*', schema: 'public', table: 'tracker_snapshots', filter: `user_id=eq.${id}` }, scheduleRefresh)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'cash_accounts', filter: `user_id=eq.${id}` }, scheduleRefresh)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'cash_ledger', filter: `user_id=eq.${id}` }, scheduleRefresh);
      }
      channel = ch.subscribe();
    })();

    return () => {
      cancelled = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [adminMode, isAuthenticated, options.preloadedState, refreshFromCloud]);

  // On mount + auth, try loading from cloud and merge with local
  useEffect(() => {
    if (adminMode || options.preloadedState) return; // skip cloud sync in admin mode
    if (!isAuthenticated) return;

    let cancelled = false;

    // Helper: load cash from dedicated tables and apply to state.
    // Called regardless of whether tracker_snapshots has data, because
    // cash_accounts / cash_ledger are the single source of truth for cash.
    const applyCashFromCloud = () => {
      loadCashFromCloud().then(cashData => {
        if (cancelled) return;
        if (!cashData) return;
        // Cash tables are authoritative — replace state's cash arrays even
        // when empty (the only way a "clear cash" propagates across devices).
        setState(prev => {
          const next = {
            ...prev,
            cashAccounts: cashData.accounts,
            cashLedger: cashData.ledger,
          };
          stateRef.current = next;
          // Persist to localStorage so the next page load starts with
          // correct cash data instead of empty arrays.
          saveTrackerState(next);
          return next;
        });
      }).catch((err) => { console.error('[useTrackerState] cash cloud sync failed:', err); });
    };

    // Cash is loaded from its own dedicated tables (cash_accounts /
    // cash_ledger), entirely independent of the tracker_snapshots blob —
    // applyCashFromCloud only ever merges into whatever `prev` state exists
    // via a functional setState, so it doesn't need to wait for the
    // snapshot fetch below to resolve first. Firing it here, in parallel,
    // means a cash-focused page (Cash Management) isn't stuck waiting on a
    // potentially large, multi-merchant-member snapshot fetch it barely
    // needs before its own accounts/ledger can even start loading.
    applyCashFromCloud();

    loadTrackerStateFromCloud().then((cloudSnapshot) => {
      const cloudState = cloudSnapshot?.state;
      if (cloudSnapshot && isTrackerDataCleared()) clearedStateLoadedRef.current = true;
      if (cancelled) return;
      setCloudLoaded(true);

      if (!cloudState) {
        // No cloud state yet. Only push local if it actually has data —
        // a fresh PWA install with empty localStorage must NOT upload an
        // empty row that would later be mistaken for "cloud has nothing".
        const s = stateRef.current;
        const hasData =
          (s.batches?.length ?? 0) > 0 ||
          (s.trades?.length ?? 0) > 0 ||
          (s.customers?.length ?? 0) > 0 ||
          (s.cashAccounts?.length ?? 0) > 0 ||
          (s.cashLedger?.length ?? 0) > 0;
        if (hasData) saveTrackerState(s);
        return;
      }

      // Cloud is AUTHORITATIVE on mount for snapshot collections (batches,
      // trades, customers, suppliers). A union with localStorage / inFlight
      // would re-introduce items that were deleted on another device since
      // this device's last open — union has no way to express "deleted".
      //
      // Cash is the exception: the snapshot intentionally carries empty cash
      // arrays (the dedicated cash_accounts / cash_ledger tables are the
      // source of truth for cash). If we set state from cloudState verbatim,
      // cash arrays go empty for the ~500ms that loadCashFromCloud takes —
      // the user sees their cash hide and reappear on every page mount.
      // Preserve the in-memory cash arrays through the snapshot rebuild;
      // the applyCashFromCloud() call fired in parallel above will replace
      // them with the authoritative cash-table data the moment it returns,
      // whether that happens before or after this snapshot rebuild.
      const cloudStateWithCash: Partial<TrackerState> = {
        ...cloudState,
        cashAccounts: stateRef.current.cashAccounts ?? [],
        cashLedger: stateRef.current.cashLedger ?? [],
      };
      const rebuilt = buildStateFrom(cloudStateWithCash, {
        lowStockThreshold: options.lowStockThreshold,
        priceAlertThreshold: options.priceAlertThreshold,
        range: options.range,
        currency: options.currency,
      });

      setState(rebuilt.state);
      stateRef.current = rebuilt.state;
      setDerived(rebuilt.derived);
      saveTrackerState(rebuilt.state);
    }).catch((err) => {
      console.error('[useTrackerState] cloud load failed:', err);
      setCloudLoaded(true);
    });

    return () => { cancelled = true; };
  }, [adminMode, isAuthenticated, options.preloadedState]);

  return { state, derived, applyState, applyStateAndCommit, cloudLoaded, clearedAccountIds };
}
