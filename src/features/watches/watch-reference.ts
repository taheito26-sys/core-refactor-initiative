// ─── Reference numbers read from a barcode, QR code or printed text ───

export type RefEntry = [number, string, string];
export type RefIndex = { brands: string[]; refs: Record<string, RefEntry | RefEntry[]> };
export type RefMatch = { brand: string; model: string; reference: string };

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const entries = (value: RefEntry | RefEntry[]) => (Array.isArray(value[0]) ? (value as RefEntry[]) : [value as RefEntry]);

/** Splits scanned text into the pieces that could be a reference: URL parts, labelled fields, long codes. */
export function referenceCandidates(payload: string) {
  const out = new Set<string>();
  const add = (v: string) => {
    const k = key(v);
    if (k.length >= 5 && /\d/.test(k)) out.add(v.trim());
  };
  add(payload);
  for (const part of payload.split(/[\s,;:|=&?#\n\r\t"']+|\/(?=[^/]*$)/)) add(part);
  for (const part of payload.split(/[\s,;|\n\r\t"']+/)) for (const piece of part.split('/')) add(piece);
  return [...out];
}

/**
 * Finds the brand and model of a scanned reference. A full catalogue reference ends in a dial or bracelet
 * code (126500LN-0001), while a card or box usually prints the short form (126500LN), so a prefix counts
 * when every catalogue entry it matches belongs to one brand and model.
 */
export function resolveReference(payload: string, index: RefIndex): RefMatch | null {
  for (const candidate of referenceCandidates(payload)) {
    for (const k of new Set([key(candidate), key(candidate).replace(/^m(?=\d)/, '')])) {
      if (k.length < 5) continue;
      const exact = index.refs[k];
      if (exact) {
        const [b, family, reference] = entries(exact)[0];
        return { brand: index.brands[b], model: family, reference };
      }
      const hits: RefEntry[] = [];
      for (const [candidateKey, value] of Object.entries(index.refs))
        if (k.length >= 6 && candidateKey.startsWith(k)) hits.push(...entries(value));
      if (hits.length && hits.every((h) => h[0] === hits[0][0] && h[1] === hits[0][1])) {
        const shortest = hits.reduce((a, h) => (h[2].length < a[2].length ? h : a));
        return { brand: index.brands[shortest[0]], model: shortest[1], reference: candidate.replace(/^m(?=\d)/i, '').toUpperCase() };
      }
    }
  }
  return null;
}

let loading: Promise<RefIndex> | undefined;
export function loadReferenceIndex() {
  loading ??= fetch('/watch-catalog/ref-index.json')
    .then((r) => {
      if (!r.ok) throw new Error('Reference index unavailable');
      return r.json() as Promise<RefIndex>;
    })
    .catch((error) => {
      loading = undefined;
      throw error;
    });
  return loading;
}
