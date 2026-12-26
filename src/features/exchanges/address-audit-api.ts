// Public TronGrid reads for one address, made straight from the browser. Nothing is signed or stored.

import { tronAddressHex, USDT_TRC20_CONTRACT } from '../../../supabase/functions/_shared/tron';

const TRONGRID = 'https://api.trongrid.io';

/** The GasFree service's controller contract on Tron, which derives each wallet's GasFree address. */
export const GASFREE_CONTROLLER = 'TFFAMQLZybALaLb4uxHA9RBE7pxhUAjF3U';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** TronGrid returns at most 200 transfers a call; one load reads up to this many calls. */
export const CALLS_PER_LOAD = 5;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function tronGrid(path: string, body?: unknown) {
  const init = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined;
  let res = await fetch(`${TRONGRID}${path}`, init);
  // Without an API key TronGrid allows only a few calls a second.
  for (let attempt = 1; res.status === 429 && attempt <= 4; attempt++) {
    await wait(attempt * 1500);
    res = await fetch(`${TRONGRID}${path}`, init);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(`Tron network request failed (${res.status})`);
  return json;
}

export async function fetchAuditBalances(address: string): Promise<{ usdt: number; trx: number }> {
  const hex = await tronAddressHex(address);
  if (!hex) throw new Error('Not a Tron address');
  const call = await tronGrid('/wallet/triggerconstantcontract', {
    owner_address: address,
    contract_address: USDT_TRC20_CONTRACT,
    function_selector: 'balanceOf(address)',
    parameter: hex.padStart(64, '0'),
    visible: true,
  });
  const word = call.constant_result?.[0];
  if (!word) throw new Error('Could not read the USDT balance');
  const account = await tronGrid(`/v1/accounts/${address}`);
  return { usdt: Number(BigInt(`0x${word}`)) / 1e6, trx: Number(account.data?.[0]?.balance ?? 0) / 1e6 };
}

/** A 20-byte account id in hex, written as a Tron address. */
async function toTronAddress(hex: string): Promise<string> {
  const bytes = new Uint8Array(25);
  for (let i = 0; i < 21; i++) bytes[i] = parseInt(`41${hex}`.slice(i * 2, i * 2 + 2), 16);
  const first = await crypto.subtle.digest('SHA-256', bytes.slice(0, 21));
  bytes.set(new Uint8Array(await crypto.subtle.digest('SHA-256', first)).slice(0, 4), 21);
  let n = bytes.reduce((sum, byte) => sum * 256n + BigInt(byte), 0n);
  let text = '';
  for (; n > 0n; n /= 58n) text = BASE58[Number(n % 58n)] + text;
  return text;
}

/**
 * The wallet's GasFree address, when it has been used. Money paid from it is
 * not in the main address's history. Every wallet has one on paper, so an
 * unused one gives null.
 */
export async function fetchUsedGasFreeAddress(address: string): Promise<string | null> {
  const hex = await tronAddressHex(address);
  if (!hex) return null;
  const call = await tronGrid('/wallet/triggerconstantcontract', {
    owner_address: address,
    contract_address: GASFREE_CONTROLLER,
    function_selector: 'getGasFreeAddress(address)',
    parameter: hex.padStart(64, '0'),
    visible: true,
  });
  const word = call.constant_result?.[0];
  if (!word) return null;
  const gasFree = await toTronAddress(word.slice(-40));
  if (gasFree === address) return null;
  const query = new URLSearchParams({ limit: '1', only_confirmed: 'true', contract_address: USDT_TRC20_CONTRACT });
  const json = await tronGrid(`/v1/accounts/${gasFree}/transactions/trc20?${query}`);
  return json.data?.length ? gasFree : null;
}

/** Raw transfer records, newest first. `next` is where older records continue, or empty at the end. */
export async function fetchAuditRecords(address: string, from: string): Promise<{ records: unknown[]; next: string }> {
  const records: unknown[] = [];
  let next = from;
  for (let call = 0; call < CALLS_PER_LOAD; call++) {
    const query = new URLSearchParams({ limit: '200', only_confirmed: 'true', contract_address: USDT_TRC20_CONTRACT });
    if (next) query.set('fingerprint', next);
    const json = await tronGrid(`/v1/accounts/${address}/transactions/trc20?${query}`);
    // A refusal must show as an error, never as an address with no transfers.
    if (json.success === false || !Array.isArray(json.data)) throw new Error('Tron network request failed');
    records.push(...json.data);
    next = json.meta?.fingerprint ?? '';
    if (!next) break;
    await wait(300);
  }
  return { records, next };
}
