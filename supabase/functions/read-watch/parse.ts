// Pure parsing of the vision model's answer, kept free of Deno APIs so the Vitest suite can import it.

export interface WatchReading {
  brand: string;
  model: string;
  reference: string;
  serialNumber: string;
}

const clean = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

/**
 * Accepts the model's reply, which should be one JSON object but may arrive wrapped in prose or a code
 * fence. Returns null unless at least a brand or a model was identified; every field it could not read
 * comes back empty so the merchant fills only the gaps.
 */
export function parseWatchReading(text: string): WatchReading | null {
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const reading = {
    brand: clean(r.brand, 60),
    model: clean(r.model, 80),
    reference: clean(r.reference, 40),
    serialNumber: clean(r.serial_number, 40),
  };
  return reading.brand || reading.model ? reading : null;
}
