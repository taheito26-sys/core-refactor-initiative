/**
 * Client-side encryption for the secret vault.
 *
 * A random data key encrypts the entries. That key is stored only wrapped, once
 * under the passphrase and once under a recovery code, so the server never holds
 * anything that can open the vault.
 */

export const VAULT_ITERATIONS = 600_000;

export interface VaultHeader {
  iterations: number;
  pass_salt: string;
  pass_iv: string;
  pass_wrapped: string;
  recovery_salt: string;
  recovery_iv: string;
  recovery_wrapped: string;
}

export interface VaultPayload {
  title: string;
  secret: string;
  note: string;
  deleted?: boolean;
  savedAt: number;
}

export interface SealedEntry {
  entry_id: string;
  iv: string;
  data: string;
}

export type UnlockMethod = 'passphrase' | 'recovery';

/** Without I, L, O and U, which are easy to misread on paper. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const enc = new TextEncoder();
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  let out = '';
  for (const b of new Uint8Array(bytes)) out += String.fromCharCode(b);
  return btoa(out);
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));

export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
}

function newRecoveryCode(): string {
  const chars = Array.from(random(32), b => CODE_ALPHABET[b % 32]).join('');
  return chars.match(/.{4}/g)!.join('-');
}

async function derive(secret: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function wrap(raw: Uint8Array, secret: string, iterations: number) {
  const salt = random(16);
  const iv = random(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await derive(secret, salt, iterations), raw as BufferSource);
  return { salt: toBase64(salt), iv: toBase64(iv), wrapped: toBase64(data) };
}

/** Rejects when the passphrase or recovery code is wrong. */
async function unwrap(header: VaultHeader, secret: string, method: UnlockMethod): Promise<Uint8Array> {
  const [salt, iv, wrapped] = method === 'passphrase'
    ? [header.pass_salt, header.pass_iv, header.pass_wrapped]
    : [header.recovery_salt, header.recovery_iv, header.recovery_wrapped];
  const text = method === 'recovery' ? normalizeRecoveryCode(secret) : secret.normalize('NFKC');
  const key = await derive(text, fromBase64(salt), header.iterations);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, key, fromBase64(wrapped)));
}

const dataKey = (raw: Uint8Array) => crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function createVaultKeys(passphrase: string, iterations = VAULT_ITERATIONS) {
  const raw = random(32);
  const recoveryCode = newRecoveryCode();
  const pass = await wrap(raw, passphrase.normalize('NFKC'), iterations);
  const recovery = await wrap(raw, normalizeRecoveryCode(recoveryCode), iterations);
  const header: VaultHeader = {
    iterations,
    pass_salt: pass.salt, pass_iv: pass.iv, pass_wrapped: pass.wrapped,
    recovery_salt: recovery.salt, recovery_iv: recovery.iv, recovery_wrapped: recovery.wrapped,
  };
  return { header, recoveryCode, key: await dataKey(raw) };
}

export async function unlockVault(header: VaultHeader, secret: string, method: UnlockMethod): Promise<CryptoKey> {
  return dataKey(await unwrap(header, secret, method));
}

/** The data key as text, only for handing to the phone's fingerprint-protected store. */
export async function exportDataKey(header: VaultHeader, passphrase: string): Promise<string> {
  return toBase64(await unwrap(header, passphrase, 'passphrase'));
}

export const importDataKey = (text: string): Promise<CryptoKey> => dataKey(fromBase64(text));

/** A new passphrase wrapping for the same data key, proven by the recovery code. */
export async function rewrapPassphrase(header: VaultHeader, recoveryCode: string, passphrase: string) {
  const raw = await unwrap(header, recoveryCode, 'recovery');
  const pass = await wrap(raw, passphrase.normalize('NFKC'), header.iterations);
  return { pass_salt: pass.salt, pass_iv: pass.iv, pass_wrapped: pass.wrapped };
}

/** The owner and entry ids are authenticated, so ciphertext cannot be moved between entries. */
const aad = (userId: string, entryId: string) => enc.encode(`${userId}:${entryId}`);

export async function sealEntry(key: CryptoKey, userId: string, entryId: string, payload: VaultPayload): Promise<SealedEntry> {
  const iv = random(12);
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(userId, entryId) }, key, enc.encode(JSON.stringify(payload)),
  );
  return { entry_id: entryId, iv: toBase64(iv), data: toBase64(data) };
}

export async function openEntry(key: CryptoKey, userId: string, row: SealedEntry): Promise<VaultPayload> {
  const data = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(row.iv), additionalData: aad(userId, row.entry_id) }, key, fromBase64(row.data),
  );
  return JSON.parse(new TextDecoder().decode(data));
}
