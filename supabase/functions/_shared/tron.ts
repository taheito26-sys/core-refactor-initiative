// Watch-only reading of a Tron address: only public data, never a key.

export const USDT_TRC20_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";

/** Smaller incoming amounts are ignored: scammers send dust from look-alike addresses to get them copied. */
export const MIN_TRANSFER_USDT = 1;

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** The 20-byte account id of a Tron address as hex, or null when the address or its checksum is wrong. */
export async function tronAddressHex(address: string): Promise<string | null> {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) return null;
  let n = 0n;
  for (const ch of address) n = n * 58n + BigInt(BASE58.indexOf(ch));
  const hex = n.toString(16).padStart(50, "0");
  if (hex.length !== 50 || !hex.startsWith("41")) return null;
  const bytes = new Uint8Array(25);
  for (let i = 0; i < 25; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const first = await crypto.subtle.digest("SHA-256", bytes.slice(0, 21));
  const second = new Uint8Array(await crypto.subtle.digest("SHA-256", first));
  if (toHex(second.slice(0, 4)) !== toHex(bytes.slice(21))) return null;
  return toHex(bytes.slice(1, 21));
}

/**
 * The address inside pasted text. Phones add invisible direction marks, spaces
 * and line breaks, and share sheets add words around it; the checksum still
 * decides whether what is picked out is a real address.
 */
export function cleanTronAddress(text: string): string {
  const visible = text.replace(/[\s\p{Cc}\p{Cf}]/gu, "");
  return visible.match(/T[1-9A-HJ-NP-Za-km-z]{33}/)?.[0] ?? visible;
}

export interface TronTransferRow {
  kind: "network";
  direction: "in" | "out";
  asset: "USDT";
  amount: number;
  status: "completed";
  reference: string;
  counterparty: string | null;
  network: "TRC20";
  transfer_time: string | null;
  raw: unknown;
}

/**
 * Turns TronGrid TRC20 records into transfer rows. Other tokens (including
 * fakes that call themselves USDT), approvals and dust are left out, and several
 * movements to the same side inside one transaction are added together.
 * With `perAddress`, each other address keeps its own row and amount.
 */
export function parseTrc20Transfers(records: unknown[], address: string, perAddress = false): TronTransferRow[] {
  const byKey = new Map<string, TronTransferRow>();
  // A GasFree send pays its fee in the same transaction, so the other side is taken from the largest part.
  const largest = new Map<string, number>();
  for (const record of records) {
    // deno-lint-ignore no-explicit-any
    const r = record as any;
    if (r?.type !== "Transfer" || r.token_info?.address !== USDT_TRC20_CONTRACT) continue;
    if (r.from === r.to || (r.from !== address && r.to !== address)) continue;
    const direction: "in" | "out" = r.to === address ? "in" : "out";
    const amount = Number(r.value) / 1e6;
    if (!r.transaction_id || !(amount > 0)) continue;
    const other = (direction === "in" ? r.from : r.to) ?? "";
    const key = `${direction}|${r.transaction_id}${perAddress ? `|${other}` : ""}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.amount = Math.round((existing.amount + amount) * 1e6) / 1e6;
      if (amount > largest.get(key)!) {
        largest.set(key, amount);
        existing.counterparty = (direction === "in" ? r.from : r.to) ?? null;
      }
      continue;
    }
    largest.set(key, amount);
    byKey.set(key, {
      kind: "network",
      direction,
      asset: "USDT",
      amount,
      status: "completed",
      reference: String(r.transaction_id),
      counterparty: (direction === "in" ? r.from : r.to) ?? null,
      network: "TRC20",
      transfer_time: r.block_timestamp ? new Date(Number(r.block_timestamp)).toISOString() : null,
      raw: r,
    });
  }
  // Dust is judged on the whole transaction, so a small fee beside a payment stays in.
  const whole = new Map<string, number>();
  for (const row of byKey.values()) {
    const key = `${row.direction}|${row.reference}`;
    whole.set(key, (whole.get(key) ?? 0) + row.amount);
  }
  return [...byKey.values()].filter((row) => whole.get(`${row.direction}|${row.reference}`)! >= MIN_TRANSFER_USDT);
}
