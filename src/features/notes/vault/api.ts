import { supabase } from '@/integrations/supabase/client';
import type { SealedEntry, VaultHeader } from './crypto';

export interface VaultRow extends SealedEntry {
  id: string;
  created_at: string;
}

export interface VaultData {
  header: VaultHeader | null;
  rows: VaultRow[];
  /** True when the server could not be reached and this is the copy kept on the device. */
  offline: boolean;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const table = (name: 'secret_vaults' | 'secret_vault_entries') => supabase.from(name as any) as any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const PAGE = 1000;
/** Holds ciphertext only, so the vault can still be opened without a connection. */
const cacheKey = (userId: string) => `secret-vault:${userId}`;

export async function loadVault(userId: string): Promise<VaultData> {
  try {
    const head = await table('secret_vaults').select('*').maybeSingle();
    if (head.error) throw head.error;
    const rows: VaultRow[] = [];
    for (let from = 0; head.data; from += PAGE) {
      const page = await table('secret_vault_entries').select('*').order('created_at').order('id').range(from, from + PAGE - 1);
      if (page.error) throw page.error;
      rows.push(...page.data);
      if (page.data.length < PAGE) break;
    }
    const data: VaultData = { header: head.data ?? null, rows, offline: false };
    if (data.header) {
      try { localStorage.setItem(cacheKey(userId), JSON.stringify(data)); } catch { /* storage full: online still works */ }
    }
    return data;
  } catch (error) {
    const cached = localStorage.getItem(cacheKey(userId));
    if (cached) return { ...(JSON.parse(cached) as VaultData), offline: true };
    throw error;
  }
}

export async function createVault(header: VaultHeader): Promise<void> {
  const { error } = await table('secret_vaults').insert(header);
  if (error) throw error;
}

export async function savePassphrase(userId: string, wrapping: Pick<VaultHeader, 'pass_salt' | 'pass_iv' | 'pass_wrapped'>): Promise<void> {
  const { error } = await table('secret_vaults').update(wrapping).eq('user_id', userId);
  if (error) throw error;
}

export async function appendEntries(entries: SealedEntry[]): Promise<void> {
  if (!entries.length) return;
  const { error } = await table('secret_vault_entries').insert(entries);
  if (error) throw error;
}
