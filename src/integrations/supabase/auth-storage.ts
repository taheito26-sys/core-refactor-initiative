import { createStore, get, update } from 'idb-keyval';

// Protect session and PKCE values in localStorage exports. Same-origin code
// can still use the key, so this must be paired with the site's script policy.
const keys = createStore('raseed-auth', 'keys');
const keyName = 'session-v1';
const prefix = 'raseed:v1:';
const encoder = new TextEncoder();

async function deviceKey(): Promise<CryptoKey> {
  const existing = await get<CryptoKey>(keyName, keys);
  if (existing) return existing;
  const candidate = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  // Two tabs can start together. Select the winner in one read/write transaction.
  await update<CryptoKey>(keyName, current => current ?? candidate, keys);
  const saved = await get<CryptoKey>(keyName, keys);
  if (!saved) throw new Error('Browser key storage unavailable');
  return saved;
}

async function seal(name: string, value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(name) },
    await deviceKey(), encoder.encode(value),
  );
  const bytes = new Uint8Array(iv.length + data.byteLength);
  bytes.set(iv);
  bytes.set(new Uint8Array(data), iv.length);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return prefix + btoa(binary);
}

async function open(name: string, value: string): Promise<string> {
  const bytes = Uint8Array.from(atob(value.slice(prefix.length)), c => c.charCodeAt(0));
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encoder.encode(name) },
    await deviceKey(), bytes.slice(12),
  );
  return new TextDecoder().decode(decrypted);
}

export function createAuthStorage() {
  // Some private WebViews cannot persist CryptoKeys. Never save plaintext
  // in that case. The session lasts until this page is closed or reloaded.
  const memory = new Map<string, string>();
  let pending = Promise.resolve();
  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(operation);
    pending = result.then(() => {}, () => {});
    return result;
  }

  async function save(name: string, value: string, migrating = false) {
    try {
      const encrypted = await seal(name, value);
      if (migrating && localStorage.getItem(name) !== value) return false;
      localStorage.setItem(name, encrypted);
      memory.delete(name);
    } catch {
      try {
        if (migrating && localStorage.getItem(name) !== value) return false;
        localStorage.removeItem(name);
      } catch { /* Browser storage disabled. */ }
      memory.set(name, value);
    }
    return true;
  }

  return {
    getItem(name: string) {
      return serialize(async () => {
        if (memory.has(name)) return memory.get(name)!;
        let value: string | null;
        try { value = localStorage.getItem(name); } catch { return null; }
        if (!value) return null;
        if (value.startsWith(prefix)) {
          try { return await open(name, value); } catch { return null; }
        }
        // Previous releases used the Supabase SDK's plain JSON representation.
        try { JSON.parse(value); } catch { return null; }
        if (await save(name, value, true)) return value;
        // Another tab migrated, refreshed or removed the session while we waited.
        try {
          const latest = localStorage.getItem(name);
          return latest?.startsWith(prefix) ? await open(name, latest) : null;
        } catch { return null; }
      });
    },
    setItem(name: string, value: string) {
      return serialize(async () => { await save(name, value); });
    },
    removeItem(name: string) {
      return serialize(async () => {
        memory.delete(name);
        try { localStorage.removeItem(name); } catch { /* Browser storage disabled. */ }
      });
    },
  };
}
