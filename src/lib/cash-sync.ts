import { encodeCustodyAccountNotes, decodeCustodyAccountNotes } from '@/features/cash/custody-account-link';
import { decodeSmsLink, encodeSmsLink } from '@/features/bank-sms/links';
import { encodeOverdraftFlag, decodeOverdraftFlag } from '@/features/cash/account-overdraft';
import { trackAppSave } from './app-update-saves';
import { supabase } from '@/integrations/supabase/client';
import type { CashAccount, CashLedgerEntry } from './tracker-helpers';
import { isTrackerClearInProgress, isTrackerDataCleared, getTrackerWriteGeneration, writeGenerationSuperseded } from './tracker-backup';

const DISABLE_CASH_CLOUD_SYNC = false;

/**
 * Flips to true the first time loadCashFromCloud successfully reaches the
 * cloud this session. Reconcile-deletes in saveCashToCloud are gated on
 * this flag — an empty local state BEFORE cloud has loaded means "we don't
 * know what's in cloud yet", NOT "the user wants to clear everything".
 * Without this gate, a debounced auto-save firing during the post-mount
 * race window wipes every cash row the user has.
 */
let _cashLoadedUserId: string | null = null;
let _cashSyncEpoch = 0;
let _cashClearInProgress = false;
const pendingCashWrites = new Set<Promise<void>>();

// The rows the cloud is known to hold exactly as written here, by id. A save sends only the rows
// that differ, instead of uploading the whole cash history every time.
type CloudRow = { id: string; updated_at?: string };
const _cloudAccounts = new Map<string, string>();
const _cloudLedger = new Map<string, string>();
const fingerprint = ({ updated_at: _stamp, ...row }: CloudRow) => JSON.stringify(row);
// Writes still awaiting a reply, by row id, and the ids written by more than one of them at once.
const _writing = new Map<string, number>();
const _overlapped = new Set<string>();
let _writesStarted = 0;
const changedRows = <T extends CloudRow>(rows: T[], known: Map<string, string>) =>
  rows.filter(row => _writing.has(row.id) || known.get(row.id) !== fingerprint(row));
const remember = (rows: CloudRow[], known: Map<string, string>) =>
  rows.forEach(row => known.set(row.id, fingerprint(row)));

/**
 * Marks rows as unconfirmed while they are being written. The returned function records them as
 * held by the cloud, unless another write of the same row overlapped: replies can land in either
 * order, so such a row is sent again next time.
 */
function startWrite(rows: CloudRow[], known: Map<string, string>): (saved: boolean) => void {
  _writesStarted += 1;
  for (const { id } of rows) {
    known.delete(id);
    if (_writing.has(id)) _overlapped.add(id);
    _writing.set(id, (_writing.get(id) ?? 0) + 1);
  }
  const epoch = _cashSyncEpoch;
  return saved => {
    for (const row of rows) {
      if (saved && epoch === _cashSyncEpoch && !_overlapped.has(row.id)) remember([row], known);
      const left = (_writing.get(row.id) ?? 1) - 1;
      if (left > 0) _writing.set(row.id, left);
      else { _writing.delete(row.id); _overlapped.delete(row.id); }
    }
  };
}
function forgetCloudRows(): void {
  _cloudAccounts.clear();
  _cloudLedger.clear();
}

export function resetCashSyncSession(): void {
  forgetCloudRows();
  _cashLoadedUserId = null;
  _cashSyncEpoch += 1;
}

const LEGACY_LEDGER_TYPE_MAP: Record<CashLedgerEntry['type'], string> = {
  opening: 'opening',
  deposit: 'deposit',
  sale_deposit: 'deposit',
  withdrawal: 'withdrawal',
  transfer_in: 'transfer_in',
  transfer_out: 'transfer_out',
  stock_purchase: 'stock_purchase',
  stock_refund: 'stock_refund',
  stock_edit_adjust: 'stock_edit_adjust',
  reconcile: 'reconcile',
  merchant_funding_out: 'transfer_out',
  merchant_funding_return: 'transfer_in',
  merchant_sale_proceeds: 'deposit',
  merchant_settlement_in: 'transfer_in',
  merchant_settlement_out: 'transfer_out',
  merchant_fee: 'withdrawal',
  merchant_adjustment: 'reconcile',
  loan_disbursement: 'withdrawal',
  loan_repayment: 'deposit',
};

/**
 * Values accepted by the cash_ledger_type_check constraint. Anything outside
 * this set makes Postgres reject the row — and because we upsert the ledger
 * as a single batch, one bad row fails EVERY entry in that save, silently
 * (the error is only console.warn'd). Coercing unknown types to a safe,
 * direction-appropriate value keeps a new client-side type from wiping out
 * an entire cash save.
 */
const DB_ALLOWED_LEDGER_TYPES = new Set([
  'opening', 'deposit', 'withdrawal',
  'transfer_in', 'transfer_out',
  'stock_purchase', 'stock_refund', 'stock_edit_adjust',
  'reconcile', 'order_receipt', 'sale_deposit',
  'merchant_funding_out', 'merchant_funding_return', 'merchant_sale_proceeds',
  'merchant_settlement_in', 'merchant_settlement_out', 'merchant_fee', 'merchant_adjustment',
  'loan_disbursement', 'loan_repayment',
]);

/** Values accepted by the cash_ledger_linked_entity_type_check constraint. */
const DB_ALLOWED_LINKED_ENTITY_TYPES = new Set(['batch', 'trade', 'customer_order', 'relationship', 'settlement', 'loan']);

function normalizeLegacyAccountType(type: CashAccount['type']): 'hand' | 'bank' | 'vault' {
  return type === 'merchant_custody' ? 'vault' : type;
}

// Type adapters (camelCase <-> snake_case)

export function accountToRow(a: CashAccount, userId: string) {
  return {
    id: a.id,
    user_id: userId,
    name: a.name,
    type: normalizeLegacyAccountType(a.type),
    currency: a.currency,
    status: a.status,
    bank_name: a.bankName ?? null,
    branch: a.branch ?? null,
    notes: encodeSmsLink(encodeOverdraftFlag(encodeCustodyAccountNotes(a), a.allowNegative), a.smsLink),
    last_reconciled: a.lastReconciled ?? null,
    is_merchant_account: a.isMerchantAccount ?? a.type === 'merchant_custody',
    created_at: a.createdAt,
    updated_at: new Date().toISOString(),
  };
}

export function rowToAccount(row: Record<string, unknown>): CashAccount {
  const isMerchantAccount = (row.is_merchant_account as boolean | null) ?? false;
  const sms = decodeSmsLink(row.notes as string | null);
  const overdraft = decodeOverdraftFlag(sms.notes);
  const decoded: ReturnType<typeof decodeCustodyAccountNotes> = isMerchantAccount ? decodeCustodyAccountNotes(overdraft.notes) : { notes: overdraft.notes ?? undefined, link: {} };

  return {
    id: row.id as string,
    name: row.name as string,
    type: isMerchantAccount ? 'merchant_custody' : (row.type as CashAccount['type']),
    currency: row.currency as CashAccount['currency'],
    status: row.status as 'active' | 'inactive',
    bankName: (row.bank_name as string | null) ?? undefined,
    branch: (row.branch as string | null) ?? undefined,
    notes: decoded.notes,
    lastReconciled: (row.last_reconciled as number | null) ?? undefined,
    merchantId: (row.merchant_id as string | null) ?? decoded.link.merchantId,
    relationshipId: (row.relationship_id as string | null) ?? decoded.link.relationshipId,
    purpose: (row.purpose as CashAccount['purpose']) ?? decoded.link.purpose ?? 'custody',
    isMerchantAccount,
    allowNegative: overdraft.allowNegative || undefined,
    ...(sms.link ? { smsLink: sms.link } : {}),
    createdAt: row.created_at as number,
  };
}

/**
 * cash_ledger has no column for banknote breakdowns, and adding one requires
 * a migration this client cannot apply to the live database. Instead the
 * breakdown rides inside the existing `note` TEXT column as a trailing
 * machine-readable marker, and is split back out on read — round-tripping
 * losslessly through the relational table without a schema change. Every
 * consumer of CashLedgerEntry.note only ever sees the decoded, clean note.
 */
export function encodeNoteWithBreakdown(
  note: string | undefined,
  breakdown: Record<number, number> | undefined,
  expenseCategory?: string,
): string | null {
  const base = (note ?? '').trim();
  const parts = Object.entries(breakdown ?? {})
    .filter(([, count]) => count > 0)
    .map(([denom, count]) => `${denom}x${count}`)
    .join(',');
  // The expense category rides the same way (a withdrawal's reason), as a
  // second trailing marker; decoding strips markers in either order.
  const markers = [
    expenseCategory && /^[a-z_]+$/.test(expenseCategory) ? `[[cat:${expenseCategory}]]` : '',
    parts ? `[[bn:${parts}]]` : '',
  ].filter(Boolean).join(' ');
  if (!markers) return base || null;
  return base ? `${base} ${markers}` : markers;
}

export function decodeNoteWithBreakdown(
  raw: string | null | undefined,
): { note?: string; banknoteBreakdown?: Record<number, number>; expenseCategory?: string } {
  if (!raw) return {};
  let rest = raw;
  let breakdownText: string | null = null;
  let expenseCategory: string | undefined;
  for (;;) {
    const match = rest.match(/\s*\[\[(bn|cat):([^\]]*)\]\]\s*$/);
    if (!match) break;
    if (match[1] === 'bn') breakdownText = match[2]; else expenseCategory = match[2];
    rest = rest.slice(0, match.index);
  }
  if (breakdownText === null && expenseCategory === undefined) return { note: raw };
  const cleaned = rest.trim();
  const breakdown: Record<number, number> = {};
  for (const pair of (breakdownText ?? '').split(',')) {
    const [denomStr, countStr] = pair.split('x');
    const denom = Number(denomStr);
    const count = Number(countStr);
    if (denom > 0 && count > 0) breakdown[denom] = count;
  }
  return {
    note: cleaned || undefined,
    banknoteBreakdown: Object.keys(breakdown).length > 0 ? breakdown : undefined,
    expenseCategory,
  };
}

export function entryToRow(e: CashLedgerEntry, userId: string) {
  // A type the database already accepts keeps its own name; only genuinely
  // unknown values fall back to the legacy generic mapping.
  const mappedType = DB_ALLOWED_LEDGER_TYPES.has(e.type) ? e.type : (LEGACY_LEDGER_TYPE_MAP[e.type] ?? e.type);
  // Never send a value the CHECK constraint would reject — a single rejected
  // row fails the whole batch upsert and the entry is lost without a trace.
  const normalizedType = DB_ALLOWED_LEDGER_TYPES.has(mappedType)
    ? mappedType
    : (e.direction === 'in' ? 'deposit' : 'withdrawal');
  const linkedEntityType =
    e.linkedEntityType && DB_ALLOWED_LINKED_ENTITY_TYPES.has(e.linkedEntityType)
      ? e.linkedEntityType
      : null;
  return {
    id: e.id,
    user_id: userId,
    account_id: e.accountId,
    contra_account_id: e.contraAccountId ?? null,
    ts: e.ts,
    type: normalizedType,
    direction: e.direction,
    amount: e.amount,
    currency: e.currency,
    note: encodeNoteWithBreakdown(e.note, e.banknoteBreakdown, e.expenseCategory),
    linked_entity_id: linkedEntityType ? e.linkedEntityId ?? null : null,
    linked_entity_type: linkedEntityType,
    batch_id: e.batchId ?? null,
  };
}

export function rowToEntry(row: Record<string, unknown>): CashLedgerEntry {
  const { note, banknoteBreakdown, expenseCategory } = decodeNoteWithBreakdown(row.note as string | null);
  return {
    id: row.id as string,
    ts: row.ts as number,
    type: row.type as CashLedgerEntry['type'],
    accountId: row.account_id as string,
    contraAccountId: (row.contra_account_id as string | null) ?? undefined,
    direction: row.direction as 'in' | 'out',
    amount: Number(row.amount),
    currency: row.currency as CashLedgerEntry['currency'],
    note,
    banknoteBreakdown,
    expenseCategory,
    linkedEntityId: (row.linked_entity_id as string | null) ?? undefined,
    linkedEntityType: (row.linked_entity_type as CashLedgerEntry['linkedEntityType']) ?? undefined,
    merchantId: (row.merchant_id as string | null) ?? undefined,
    relationshipId: (row.relationship_id as string | null) ?? undefined,
    tradeId: (row.trade_id as string | null) ?? undefined,
    orderId: (row.order_id as string | null) ?? undefined,
    batchId: (row.batch_id as string | null) ?? undefined,
    settlementId: (row.settlement_id as string | null) ?? undefined,
  };
}

/**
 * Upsert-only write of brand-new ledger entries (the custody mirror's adjustments), for callers
 * that run outside any page's tracker state. It deletes nothing, and ids are deterministic, so a
 * repeat or a second device writes the same row.
 */
export async function upsertLedgerEntriesToCloud(entries: CashLedgerEntry[]): Promise<void> {
  if (entries.length === 0) return;
  if (DISABLE_CASH_CLOUD_SYNC || _cashClearInProgress || isTrackerClearInProgress() || isTrackerDataCleared()) return;
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!user) return;
  const { error } = await (supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from('cash_ledger') as any)
    .upsert(entries.map((e) => entryToRow(e, user.id)), { onConflict: 'id' });
  if (error) throw new Error(`Cash ledger save failed: ${error.message}`);
}

// Save (full upsert)

export function saveCashToCloud(
  accounts: CashAccount[], ledger: CashLedgerEntry[], reconcile = false, replacementUserId?: string,
): Promise<void> {
  const run = () => {
    const request = persistCashToCloud(accounts, ledger, reconcile, replacementUserId);
    if (!replacementUserId) {
      pendingCashWrites.add(request);
      const done = () => { pendingCashWrites.delete(request); };
      request.then(done, done);
    }
    return request;
  };
  return trackAppSave(run(), 'cash', run);
}

async function persistCashToCloud(
  accounts: CashAccount[],
  ledger: CashLedgerEntry[],
  /**
   * Whether this call may delete cloud rows not present in `accounts`/`ledger`.
   *
   * Every page that touches TrackerState (Orders, Stock, Dashboard, Cash
   * Management) runs its own independent useTrackerState() instance, each
   * with its own in-memory copy of cashAccounts/cashLedger, and each one's
   * ordinary saves end up calling this function (cash arrays ride along in
   * every state spread). If ANY of those saves were allowed to reconcile
   * (delete-what's-missing), a page whose copy is merely stale — e.g. a tab
   * that's been open since before an account was added elsewhere — would
   * wipe real, newer cloud rows the moment it saved anything at all.
   *
   * Only the Cash Management page is the actual source of truth for cash
   * state, so only its calls may pass `reconcile: true`. Every other page's
   * incidental cash save is upsert-only — it can add/update rows it knows
   * about, but never deletes ones it doesn't.
   */
  reconcile = false,
  /** Account-scoped replacement from an explicitly confirmed tracker restore. */
  replacementUserId?: string,
): Promise<void> {
  if (_cashClearInProgress) throw new Error('A cash clear is in progress.');
  if (DISABLE_CASH_CLOUD_SYNC || (!replacementUserId && (isTrackerClearInProgress() || isTrackerDataCleared()))) return;
  const epoch = _cashSyncEpoch;
  const generation = getTrackerWriteGeneration();
  const cancelled = () => epoch !== _cashSyncEpoch || writeGenerationSuperseded(generation)
    || _cashClearInProgress || (!replacementUserId && (isTrackerClearInProgress() || isTrackerDataCleared()));
  // The stored session, not a network round trip: the database still verifies the token on every write.
  const { data: { session }, error: authError } = await supabase.auth.getSession();
  if (authError) throw authError;
  const user = session?.user;
  if (!user) throw new Error('Sign in before saving cash.');

  const uid = user.id;

  // GATED on _cashLoadedUserId: before this device's session has
  // loaded fresh cash data from the cloud at least once, its in-memory
  // accounts/ledger may still be whatever was cached in localStorage from a
  // previous session — which can be stale relative to edits/deletes made on
  // another device since. Upserting those stale rows by id would resurrect
  // a row another device just deleted, or clobber an edit it just made, even
  // though this call isn't a reconcile delete. Wait for the first
  // loadCashFromCloud() to land before writing anything.
  if (cancelled()) throw new Error('Cash write cancelled by a clear or session change.');
  if (replacementUserId && replacementUserId !== uid) throw new Error('Account changed during cash restore.');
  if (!replacementUserId && _cashLoadedUserId !== uid) throw new Error('Load current cash data before saving.');
  if (replacementUserId && accounts.length === 0 && ledger.length === 0) {
    await clearCashStateFromCloud(uid);
    return;
  }

  // A confirmed restore rewrites everything; an ordinary save sends only what differs.
  if (replacementUserId) forgetCloudRows();
  const accountRows = changedRows(accounts.map((a) => accountToRow(a, uid)), _cloudAccounts);
  if (accountRows.length > 0) {
    const finished = startWrite(accountRows, _cloudAccounts);
    let saved = false;
    try {
      const { error: accErr } = await (supabase
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .from('cash_accounts') as any)
        .upsert(accountRows, { onConflict: 'id' });
      if (accErr) {
        throw new Error(`Cash accounts save failed: ${accErr.message}`);
      }
      saved = true;
    } finally {
      finished(saved);
    }
  }

  if (cancelled()) throw new Error('Cash write cancelled by a clear or session change.');
  const rows = changedRows(ledger.map((e) => entryToRow(e, uid)), _cloudLedger);
  if (rows.length > 0) {
    const finished = startWrite(rows, _cloudLedger);
    let saved = false;
    try {
      const { error: ledErr } = await (supabase
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .from('cash_ledger') as any)
        .upsert(rows, { onConflict: 'id' });
      if (ledErr) {
        // The batch is all-or-nothing: one rejected row loses every entry in
        // this save. Fall back to per-row upserts so the rest still persist,
        // and log exactly which row is bad instead of failing silently.
        console.warn('[cash-sync] ledger batch upsert failed, retrying per row:', ledErr.message);
        for (const row of rows) {
          if (cancelled()) throw new Error('Cash write cancelled by a clear or session change.');
          const { error: rowErr } = await (supabase
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            .from('cash_ledger') as any)
            .upsert([row], { onConflict: 'id' });
          if (rowErr) {
            throw new Error(`Cash ledger save failed: ${rowErr.message}`);
          }
        }
      }
      saved = true;
    } finally {
      finished(saved);
    }
  }

  // Full reconcile: delete this user's rows whose ids are NOT in the local
  // set. Without this, a removed/cleared cash entry stays in the cloud and
  // reappears on the next merchant-wide load. Only run this for callers that
  // are the authoritative cash-management surface — see the `reconcile`
  // parameter doc above.
  if (cancelled()) throw new Error('Cash write cancelled by a clear or session change.');
  if (!reconcile) return;

  // Additional safety: if BOTH accounts and ledger are empty, skip the
  // reconcile-delete entirely. A legitimate "clear all" goes through
  // clearCashStateFromCloud() instead. This prevents a race where a
  // debounced save fires with stale empty arrays during mount/navigation
  // and wipes the cloud data.
  if (accounts.length === 0 && ledger.length === 0) return;

  const accountIds = accounts.map((a) => a.id).filter(Boolean);
  const ledgerIds = ledger.map((e) => e.id).filter(Boolean);

  const accDel = (supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from('cash_accounts') as any)
    .delete()
    .eq('user_id', uid);
  const ledDel = (supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from('cash_ledger') as any)
    .delete()
    .eq('user_id', uid);

  // Forget the rows being deleted before asking: one delete can fail after the other succeeded,
  // and anything added back must be sent again.
  const forgetDeleted = () => {
    for (const [known, ids] of [[_cloudAccounts, accountIds], [_cloudLedger, ledgerIds]] as const) {
      const kept = new Set(ids);
      for (const id of known.keys()) if (!kept.has(id)) known.delete(id);
    }
  };
  forgetDeleted();

  const [accDelRes, ledDelRes] = await Promise.all([
    accountIds.length > 0 ? accDel.not('id', 'in', `(${accountIds.map((id) => `"${id}"`).join(',')})`) : accDel,
    ledgerIds.length > 0 ? ledDel.not('id', 'in', `(${ledgerIds.map((id) => `"${id}"`).join(',')})`) : ledDel,
  ]);
  // Again, for anything a save running alongside confirmed while the delete was on its way.
  forgetDeleted();

  if (accDelRes.error) {
    throw new Error(`Cash accounts delete failed: ${accDelRes.error.message}`);
  }
  if (ledDelRes.error) {
    throw new Error(`Cash ledger delete failed: ${ledDelRes.error.message}`);
  }
}

/** Delete all cash rows for the current user. */
export async function clearCashStateFromCloud(expectedUserId?: string): Promise<void> {
  if (_cashClearInProgress) throw new Error('A cash clear is already in progress.');
  _cashClearInProgress = true;
  resetCashSyncSession();
  const epoch = _cashSyncEpoch;
  try {
    await Promise.allSettled([...pendingCashWrites]);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw new Error('Sign in before clearing cash.');

    if (epoch !== _cashSyncEpoch) throw new Error('Account changed during cash clear.');
    const uid = user.id;
    if (expectedUserId && uid !== expectedUserId) throw new Error('Account changed during cash clear.');
    const [accResult, ledResult] = await Promise.all([
      (supabase
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .from('cash_accounts') as any)
        .delete()
        .eq('user_id', uid),
      (supabase
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .from('cash_ledger') as any)
        .delete()
        .eq('user_id', uid),
    ]);

    if (accResult.error) {
      throw new Error(`Cash clear failed: ${accResult.error.message}`);
    }
    if (ledResult.error) {
      throw new Error(`Cash clear failed: ${ledResult.error.message}`);
    }
  } finally {
    _cashClearInProgress = false;
  }
}

// Load

export async function loadCashFromCloud(): Promise<{
  accounts: CashAccount[];
  ledger: CashLedgerEntry[];
} | null> {
  if (DISABLE_CASH_CLOUD_SYNC || _cashClearInProgress || isTrackerClearInProgress() || isTrackerDataCleared()) return null;
  const epoch = _cashSyncEpoch;
  const generation = getTrackerWriteGeneration();
  const writesBefore = _writesStarted;
  const writingBefore = _writing.size;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // Resolve all user IDs in the same merchant group so cash written by any
  // team member (e.g. desktop user) is visible on every device.
  let userIds: string[] = [user.id];
  try {
    const { data: myProfile } = await (supabase
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .from('merchant_profiles') as any)
      .select('merchant_id')
      .eq('user_id', user.id)
      .maybeSingle();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const merchantId = (myProfile as any)?.merchant_id as string | undefined;
    if (merchantId) {
      const { data: members } = await (supabase
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .from('merchant_profiles') as any)
        .select('user_id')
        .eq('merchant_id', merchantId);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ids = (members || []).map((m: any) => m.user_id).filter(Boolean) as string[];
      if (ids.length > 0) userIds = Array.from(new Set(ids));
    }
  } catch {
    // Non-critical — fall back to own user only
  }

  const [accResult, ledResult] = await Promise.all([
    (supabase
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .from('cash_accounts') as any)
      .select('*')
      .in('user_id', userIds)
      .order('created_at', { ascending: true }),
    (supabase
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .from('cash_ledger') as any)
      .select('*')
      .in('user_id', userIds)
      .order('ts', { ascending: true }),
  ]);

  if (accResult.error) {
    console.warn('[cash-sync] load accounts failed:', accResult.error.message);
    return null;
  }
  if (ledResult.error) {
    console.warn('[cash-sync] load ledger failed:', ledResult.error.message);
    return null;
  }

  // Cloud has been observed — reconcile-delete is now safe.
  if (epoch !== _cashSyncEpoch || writeGenerationSuperseded(generation) || isTrackerDataCleared() || isTrackerClearInProgress()) return null;
  _cashLoadedUserId = user.id;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const accounts = (accResult.data ?? []).map((r: any) => rowToAccount(r as Record<string, unknown>));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ledger = (ledResult.data ?? []).map((r: any) => rowToEntry(r as Record<string, unknown>));
  forgetCloudRows();
  // A read that ran alongside a write may be older than the cloud, so it confirms nothing.
  if (!writingBefore && writesBefore === _writesStarted) {
    remember(accounts.map((a) => accountToRow(a, user.id)), _cloudAccounts);
    remember(ledger.map((e) => entryToRow(e, user.id)), _cloudLedger);
  }

  return { accounts, ledger };
}

// Delete (for deactivated accounts cleanup - optional)

export async function deleteCashAccountFromCloud(accountId: string): Promise<void> {
  forgetCloudRows();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  await (supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from('cash_accounts') as any)
    .delete()
    .eq('id', accountId)
    .eq('user_id', user.id);
}

/** Delete specific ledger entries by ID from the cloud */
export async function deleteLedgerEntriesFromCloud(entryIds: string[]): Promise<void> {
  forgetCloudRows();
  if (entryIds.length === 0) return;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  const { error } = await (supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from('cash_ledger') as any)
    .delete()
    .in('id', entryIds)
    .eq('user_id', user.id);
  if (error) console.warn('[cash-sync] deleteLedgerEntriesFromCloud failed:', error.message);
}

/** Delete all ledger entries for a given account ID from the cloud */
export async function deleteCashAccountLedgerFromCloud(accountId: string): Promise<void> {
  forgetCloudRows();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  const { error } = await (supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from('cash_ledger') as any)
    .delete()
    .eq('account_id', accountId)
    .eq('user_id', user.id);
  if (error) console.warn('[cash-sync] deleteCashAccountLedgerFromCloud failed:', error.message);
}
