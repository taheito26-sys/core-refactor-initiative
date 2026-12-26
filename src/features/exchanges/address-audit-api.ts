// Public TronGrid reads for one address, made straight from the browser. Nothing is signed or stored.

import { tronAddressHex, USDT_TRC20_CONTRACT } from '../../../supabase/functions/_shared/tron';

const TRONGRID = 'https://api.trongrid.io';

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
