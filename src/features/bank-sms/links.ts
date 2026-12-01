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
}

export function smsLinkKey(p: Pick<SmsLink, 'sender' | 'last4' | 'currency'>): string {
  return [p.sender.toLowerCase(), p.last4, p.currency].join('|');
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
    const key = smsLinkKey(c);
    if (linked.has(key) || skip.has(key) || !c.currency) continue;
    const seen = latest.get(key);
    if (!seen || c.smsTimestamp > seen.smsTimestamp) latest.set(key, c);
  }
  return [...latest.values()].sort((a, b) => b.smsTimestamp - a.smsTimestamp);
}
