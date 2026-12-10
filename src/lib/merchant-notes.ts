import type { MerchantNote, MerchantNoteKind } from './tracker-helpers';
import { noteBodyIsEmpty, noteBodyToText } from './note-rich-text';

export const MERCHANT_NOTE_TOMBSTONE_LIMIT = 500;

export interface SaveMerchantNoteInput {
  kind: MerchantNoteKind;
  /** `YYYY-MM-DD` for a day note, `YYYY-MM` for a month note. */
  period: string;
  body: string;
}

export interface MerchantNoteSaveResult {
  notes: MerchantNote[];
  deletedMerchantNoteIds: string[];
}

const TOMBSTONE_SEPARATOR = '@';

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * Tombstones carry their deletion time as `id@deletedAt`. Without the time a
 * merchant could delete a note and then never write that day/month again,
 * because every device would keep treating the new note as deleted.
 */
export function merchantNoteTombstone(id: string, deletedAt: number): string {
  return `${id}${TOMBSTONE_SEPARATOR}${deletedAt}`;
}

export function parseMerchantNoteTombstone(value: string): { id: string; deletedAt: number } {
  const separator = value.lastIndexOf(TOMBSTONE_SEPARATOR);
  if (separator < 0) return { id: value, deletedAt: 0 };
  const deletedAt = Number(value.slice(separator + 1));
  return {
    id: value.slice(0, separator),
    deletedAt: Number.isFinite(deletedAt) ? deletedAt : 0,
  };
}

function deletedAtForNote(deletedIds: string[] | undefined, id: string): number {
  let latest = 0;
  for (const value of deletedIds || []) {
    const tombstone = parseMerchantNoteTombstone(value);
    if (tombstone.id === id) latest = Math.max(latest, tombstone.deletedAt);
  }
  return latest;
}

/** Local calendar day key, deliberately not `toISOString()` (which can shift the day). */
export function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local calendar month key, `YYYY-MM`. */
export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

export function monthDate(month: string): Date {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(year, (monthNumber || 1) - 1, 1);
}

export function dayDate(day: string): Date {
  return new Date(`${day}T12:00:00`);
}

export function merchantNoteId(kind: MerchantNoteKind, period: string): string {
  return `merchant-note:${kind}:${period}`;
}

export function getMonthNote(notes: MerchantNote[] | undefined, month: string): MerchantNote | undefined {
  const id = merchantNoteId('month', month);
  return (notes || []).find(note => note.id === id);
}

export function getDayNote(notes: MerchantNote[] | undefined, day: string): MerchantNote | undefined {
  const id = merchantNoteId('day', day);
  return (notes || []).find(note => note.id === id);
}

/** Day notes for a month, newest day first. */
export function getDayNotesForMonth(notes: MerchantNote[] | undefined, month: string): MerchantNote[] {
  return (notes || [])
    .filter(note => note.kind === 'day' && note.period.startsWith(`${month}-`))
    .sort((a, b) => b.period.localeCompare(a.period));
}

export function getNotedDays(notes: MerchantNote[] | undefined, month: string): Set<string> {
  return new Set(getDayNotesForMonth(notes, month).map(note => note.period));
}

export function searchMerchantNotes(notes: MerchantNote[] | undefined, query: string): MerchantNote[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  return (notes || [])
    .filter(note => noteBodyToText(note.body).toLocaleLowerCase().includes(needle))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Merge notebook records by id and keep the newest edit. A note id is stable
 * for its period, so two devices writing the same day converge on one record.
 */
export function mergeMerchantNotesByRecency(
  current: MerchantNote[] | undefined,
  incoming: MerchantNote[] | undefined,
): MerchantNote[] {
  const byId = new Map<string, MerchantNote>();
  for (const note of [...(current || []), ...(incoming || [])]) {
    if (!note || typeof note.id !== 'string') continue;
    const existing = byId.get(note.id);
    if (!existing || note.updatedAt >= existing.updatedAt) byId.set(note.id, note);
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function mergeDeletedMerchantNoteIds(
  current: string[] | undefined,
  incoming: string[] | undefined,
): string[] {
  const byId = new Map<string, number>();
  for (const value of [...(current || []), ...(incoming || [])]) {
    const tombstone = parseMerchantNoteTombstone(value);
    byId.set(tombstone.id, Math.max(byId.get(tombstone.id) ?? 0, tombstone.deletedAt));
  }
  return Array.from(byId.entries())
    .sort((a, b) => a[1] - b[1])
    .slice(-MERCHANT_NOTE_TOMBSTONE_LIMIT)
    .map(([id, deletedAt]) => merchantNoteTombstone(id, deletedAt));
}

export function withoutDeletedMerchantNotes(
  notes: MerchantNote[] | undefined,
  deletedIds: string[] | undefined,
): MerchantNote[] {
  const deleted = new Map<string, number>();
  for (const value of deletedIds || []) {
    const tombstone = parseMerchantNoteTombstone(value);
    deleted.set(tombstone.id, Math.max(deleted.get(tombstone.id) ?? 0, tombstone.deletedAt));
  }
  return (notes || []).filter(note => {
    const deletedAt = deleted.get(note.id);
    return deletedAt == null || note.updatedAt > deletedAt;
  });
}

/**
 * Create or update the single note for a month/day. Clearing the body removes
 * the note and tombstones its id, so a stale device cannot bring it back.
 */
export function saveMerchantNote(
  notes: MerchantNote[] | undefined,
  deletedIds: string[] | undefined,
  input: SaveMerchantNoteInput,
  now = Date.now(),
): MerchantNoteSaveResult {
  const body = input.body.trim();
  const id = merchantNoteId(input.kind, input.period);
  const existing = (notes || []).find(note => note.id === id);

  if (noteBodyIsEmpty(body)) {
    if (!existing) {
      return {
        notes: notes || [],
        deletedMerchantNoteIds: deletedIds || [],
      };
    }
    const deletedAt = Math.max(now, existing.updatedAt + 1);
    return {
      notes: (notes || []).filter(note => note.id !== id),
      deletedMerchantNoteIds: mergeDeletedMerchantNoteIds(
        deletedIds,
        [merchantNoteTombstone(id, deletedAt)],
      ),
    };
  }

  const updatedAt = Math.max(now, deletedAtForNote(deletedIds, id) + 1);
  const note: MerchantNote = {
    id,
    kind: input.kind,
    period: input.period,
    body,
    createdAt: existing?.createdAt ?? now,
    updatedAt,
  };

  return {
    notes: [note, ...(notes || []).filter(item => item.id !== id)],
    deletedMerchantNoteIds: (deletedIds || [])
      .filter(value => parseMerchantNoteTombstone(value).id !== id),
  };
}

export function deleteMerchantNote(
  notes: MerchantNote[] | undefined,
  deletedIds: string[] | undefined,
  id: string,
  now = Date.now(),
): MerchantNoteSaveResult {
  const existing = (notes || []).find(note => note.id === id);
  const deletedAt = Math.max(now, (existing?.updatedAt ?? 0) + 1);
  return {
    notes: (notes || []).filter(note => note.id !== id),
    deletedMerchantNoteIds: mergeDeletedMerchantNoteIds(
      deletedIds,
      [merchantNoteTombstone(id, deletedAt)],
    ),
  };
}
