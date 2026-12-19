// ─── Laying a change made on an older tracker state onto the newest one ───

type Row = { id: string };
const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isRows = (value: unknown): value is Row[] =>
  Array.isArray(value) && value.every(item => item && typeof item === 'object' && typeof (item as Row).id === 'string');

/**
 * `next` was built from `base`; `latest` is what the tracker holds now, after a cloud refresh or another
 * save. Only what `next` changed relative to `base` is applied to `latest`: lists of records are merged by
 * id (records added or edited are upserted, records removed are removed), anything else is taken from
 * `next`. Records the change never touched keep their newest version, so nothing a refresh brought in is lost.
 */
export function rebaseChange<T extends object>(base: T, next: T, latest: T): T {
  if (latest === base) return next;
  const out = { ...latest } as Record<string, unknown>;
  const b = base as Record<string, unknown>;
  const n = next as Record<string, unknown>;
  const l = latest as Record<string, unknown>;
  for (const key of Object.keys(n)) {
    if (sameValue(n[key], b[key])) continue;
    const before = b[key] ?? [];
    const after = n[key];
    const current = l[key] ?? [];
    if (isRows(after) && isRows(before) && isRows(current)) {
      const was = new Map(before.map(row => [row.id, row]));
      const kept = new Set(after.map(row => row.id));
      const removed = new Set(before.filter(row => !kept.has(row.id)).map(row => row.id));
      const touched = after.filter(row => !was.has(row.id) || !sameValue(row, was.get(row.id)));
      const merged = current.filter(row => !removed.has(row.id));
      for (const row of touched) {
        const at = merged.findIndex(existing => existing.id === row.id);
        if (at >= 0) merged[at] = row;
        else merged.push(row);
      }
      out[key] = merged;
    } else {
      out[key] = after;
    }
  }
  return out as T;
}
