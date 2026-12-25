import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthStorage } from '@/integrations/supabase/auth-storage';

const backing = vi.hoisted(() => ({ key: undefined as CryptoKey | undefined, disabled: false }));
vi.mock('idb-keyval', () => ({
  createStore: () => ({}),
  get: async () => {
    if (backing.disabled) throw new Error('Storage unavailable');
    return backing.key;
  },
  update: async (_name: string, select: (old?: CryptoKey) => CryptoKey) => {
    backing.key = select(backing.key);
  },
}));

const name = 'sb-test-auth-token';
const session = JSON.stringify({ access_token: 'sample-session', refresh_token: 'sample-refresh', user: { name: 'محمد' } });

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  backing.key = undefined;
  backing.disabled = false;
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Supabase auth storage', () => {
  it('migrates a previous session on first read and restores it after reload', async () => {
    localStorage.setItem(name, session);
    expect(await createAuthStorage().getItem(name)).toBe(session);
    const stored = localStorage.getItem(name);
    expect(stored).toBeTruthy();
    expect(stored).not.toContain('sample-session');
    expect(stored).not.toContain('sample-refresh');
    expect(backing.key?.extractable).toBe(false);
    expect(await createAuthStorage().getItem(name)).toBe(session);
  });

  it('respects a sign-out in another tab during migration', async () => {
    localStorage.setItem(name, session);
    const store = createAuthStorage();
    const read = store.getItem(name);
    await Promise.resolve();
    localStorage.removeItem(name);
    expect(await read).toBeNull();
    expect(localStorage.getItem(name)).toBeNull();
  });

  it('handles concurrent initialization for a session and a PKCE verifier', async () => {
    const first = createAuthStorage();
    const second = createAuthStorage();
    const verifier = JSON.stringify('sample-verifier');
    const slot = name + '-code-verifier';
    await Promise.all([first.setItem(name, session), second.setItem(slot, verifier)]);
    expect(localStorage.getItem(slot)).not.toContain('sample-verifier');
    expect(await second.getItem(name)).toBe(session);
    expect(await first.getItem(slot)).toBe(verifier);
    await first.removeItem(slot);
    expect(await second.getItem(slot)).toBeNull();
  });

  it('keeps refreshes ordered and prevents a late write after sign-out', async () => {
    const store = createAuthStorage();
    await Promise.all([store.setItem(name, session), store.setItem(name, '{"renewed":true}'), store.removeItem(name)]);
    expect(localStorage.getItem(name)).toBeNull();
    expect(await store.getItem(name)).toBeNull();
  });

  it('does not restore unreadable or misplaced records', async () => {
    const store = createAuthStorage();
    await store.setItem(name, session);
    localStorage.setItem('another-slot', localStorage.getItem(name)!);
    expect(await store.getItem('another-slot')).toBeNull();
    backing.key = undefined;
    expect(await store.getItem(name)).toBeNull();
    localStorage.setItem(name, 'not a session');
    expect(await store.getItem(name)).toBeNull();
  });

  it('keeps a session in memory if key persistence is blocked', async () => {
    backing.disabled = true;
    const store = createAuthStorage();
    localStorage.setItem(name, session);
    expect(await store.getItem(name)).toBe(session);
    expect(localStorage.getItem(name)).toBeNull();
    expect(await createAuthStorage().getItem(name)).toBeNull();
    await store.removeItem(name);
    expect(await store.getItem(name)).toBeNull();
  });
});
