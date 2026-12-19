// ─── Bank SMS ↔ cash account links ───
// A bank account seen in SMS (sender + last four digits + currency) can be
// linked to one cash account. Only linked banks are read after that, and each
// newer SMS balance sets the linked account's balance with a reconcile entry,
// so the account follows what the bank itself reports.

import type { CashAccount, CashLedgerEntry } from '@/lib/tracker-helpers';
import { getAccountBalance } from '@/lib/tracker-helpers';
import type { ParsedBalance } from './parser';

export interface SmsLink {
  sender: string;
  last4: string;
  currency: string;
  /** Timestamp of the newest SMS already applied to the account balance. */
  appliedSmsAt?: number;
  /**
   * Version of the balance rule the link was last reconciled under. Rule 2
   * ignores card messages; a link from before it may have followed a card
   * balance and is reconciled again from scratch (SMS_LINK_RULE).
   */
  rule?: number;
}

export const SMS_LINK_RULE = 2;

/** Ledger entries written by SMS reconciliation for one account. */
export function isSmsReconcileEntry(entry: { id: string; accountId: string }, accountId: string): boolean {
  return entry.accountId === accountId && entry.id.startsWith(`sms-${accountId}-`);
}

/**
 * Ledger after dropping the SMS adjustments of the given accounts so they can be rebuilt. Books on the shared
 * funds system never lose a ledger entry (a correction is a new entry), so there the old adjustments stay and
 * the next reconciliation adds the difference.
 */
export function ledgerWithoutSmsEntries<T extends { id: string; accountId: string }>(
  ledger: T[], accountIds: Set<string>, keepEnrolled: boolean,
): T[] {
  return keepEnrolled ? ledger : ledger.filter(e => !(accountIds.has(e.accountId) && isSmsReconcileEntry(e, e.accountId)));
}

/**
 * One bank, one balance. The digits a bank SMS mentions (card, reference,
 * masked account) change from message to message, so they are not part of the
 * identity: every balance from the same sender and currency is the same account.
 */
export function smsLinkKey(p: Pick<SmsLink, 'sender' | 'currency'>): string {
  return [normalizeSender(p.sender), p.currency].join('|');
}

/** Converts a key saved by an earlier version (sender|digits|currency). */
export function upgradeSmsKey(key: string): string {
  const parts = key.split('|');
  return parts.length === 3 ? [normalizeSender(parts[0]), parts[2]].join('|') : key;
}

const OFFICIAL_BANK_NAMES: Record<string, string> = {
  'al-rayan': 'Masraf Al Rayan',
  alrayan: 'Masraf Al Rayan',
  'masrafalrayan': 'Masraf Al Rayan',
  dukhanbank: 'Dukhan Bank',
  dukhan: 'Dukhan Bank',
  qnb: 'QNB',
  cbq: 'Commercial Bank',
  commercialbank: 'Commercial Bank',
  qib: 'QIB',
  qiib: 'QIIB',
  dohabank: 'Doha Bank',
  ahlibank: 'Ahli Bank',
  qdb: 'QDB',
  hsbc: 'HSBC',
};

/** The bank's name as people say it, e.g. "AL-RAYAN" becomes "Masraf Al Rayan". */
export function officialBankName(sender: string): string {
  const known = OFFICIAL_BANK_NAMES[normalizeSender(sender)];
  if (known) return known;
  const words = (sender || '').replace(/[-_.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().split(/\s+/);
  return words.map(w => (w.length <= 3 && w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(' ') || sender;
}

export function normalizeSender(address: string): string {
  return (address || '').replace(/\s+/g, '').toLowerCase();
}

// ─── Persistence inside the notes column (no schema change) ───
const marker = / ?\[\[sms-link:([^\]]*)\]\]$/;

export function encodeSmsLink(notes: string | null | undefined, link: SmsLink | undefined): string | null {
  if (!link) return notes ?? null;
  const value = encodeURIComponent(JSON.stringify(link));
  return `${notes || ''}${notes ? ' ' : ''}[[sms-link:${value}]]`;
}

export function decodeSmsLink(notes: string | null | undefined): { notes: string | null; link?: SmsLink } {
  const raw = notes ?? null;
  const found = raw ? marker.exec(raw) : null;
  if (!raw || !found) return { notes: raw };
  const rest = raw.replace(marker, '') || null;
  try {
    const value = JSON.parse(decodeURIComponent(found[1]));
    if (!value || typeof value.sender !== 'string' || typeof value.currency !== 'string') return { notes: rest };
    const link: SmsLink = {
      sender: value.sender,
      last4: typeof value.last4 === 'string' ? value.last4 : '',
      currency: value.currency,
      ...(Number.isFinite(value.appliedSmsAt) ? { appliedSmsAt: Number(value.appliedSmsAt) } : {}),
      ...(Number.isFinite(value.rule) ? { rule: Number(value.rule) } : {}),
    };
    return { notes: rest, link };
  } catch {
    return { notes: rest };
  }
}

// ─── Reconciliation ───
export interface SmsReconciliation {
  accountId: string;
  /** Absent when the balance already matched; the link's applied time still moves forward. */
  entry?: Omit<CashLedgerEntry, 'id'>;
  appliedSmsAt: number;
}

/**
 * For every active linked account whose bank sent a newer balance than the one
 * already applied, the ledger entry that brings the account to that balance.
 * Pure: the caller assigns ids and writes the state.
 */
export function planSmsReconciliation(
  accounts: CashAccount[],
  ledger: CashLedgerEntry[],
  balances: ParsedBalance[],
  now: number,
): SmsReconciliation[] {
  const latest = new Map<string, ParsedBalance>();
  for (const b of balances) {
    if (b.kind === 'card') continue;
    const key = smsLinkKey(b);
    const seen = latest.get(key);
    if (!seen || b.smsTimestamp > seen.smsTimestamp) latest.set(key, b);
  }
  const plans: SmsReconciliation[] = [];
  for (const account of accounts) {
    const link = account.smsLink;
    if (!link || account.status !== 'active' || link.currency !== account.currency) continue;
    const sms = latest.get(smsLinkKey(link));
    if (!sms || sms.smsTimestamp <= (link.appliedSmsAt ?? 0)) continue;
    const current = getAccountBalance(account.id, ledger);
    const diff = Math.round((sms.balance - current) * 100) / 100;
    const plan: SmsReconciliation = { accountId: account.id, appliedSmsAt: sms.smsTimestamp };
    if (Math.abs(diff) >= 0.01) {
      plan.entry = {
        ts: now,
        type: 'reconcile',
        accountId: account.id,
        direction: diff > 0 ? 'in' : 'out',
        amount: Math.abs(diff),
        currency: account.currency,
        note: `Bank SMS balance ${sms.balance.toFixed(2)} ${sms.currency} (${new Date(sms.smsTimestamp).toISOString()})`,
      };
    }
    plans.push(plan);
  }
  return plans;
}

/** SMS accounts not linked to any cash account and not ignored, newest first. */
export function unlinkedCandidates(
  candidates: ParsedBalance[],
  accounts: CashAccount[],
  ignored: string[],
): ParsedBalance[] {
  const linked = new Set(accounts.filter(a => a.smsLink).map(a => smsLinkKey(a.smsLink!)));
  const skip = new Set(ignored);
  const latest = new Map<string, ParsedBalance>();
  for (const c of candidates) {
    if (c.kind === 'card') continue;
    const key = smsLinkKey(c);
    if (linked.has(key) || skip.has(key) || !c.currency) continue;
    const seen = latest.get(key);
    if (!seen || c.smsTimestamp > seen.smsTimestamp) latest.set(key, c);
  }
  return [...latest.values()].sort((a, b) => b.smsTimestamp - a.smsTimestamp);
}
