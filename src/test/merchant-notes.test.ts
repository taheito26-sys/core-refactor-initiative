import { describe, expect, it } from 'vitest';
import {
  dateKey,
  deleteMerchantNote,
  getDayNote,
  getDayNotesForMonth,
  getMonthNote,
  getNotedDays,
  merchantNoteTombstone,
  mergeDeletedMerchantNoteIds,
  mergeMerchantNotesByRecency,
  monthKey,
  parseMerchantNoteTombstone,
  saveMerchantNote,
  searchMerchantNotes,
  withoutDeletedMerchantNotes,
} from '@/lib/merchant-notes';
import { buildStateFrom, mergeLocalAndCloud } from '@/lib/tracker-state';

const now = new Date(2026, 11, 9, 12, 0, 0).getTime();

describe('merchant notebook model', () => {
  it('creates one stable month note and one stable day note', () => {
    const month = saveMerchantNote([], [], { kind: 'month', period: '2026-12', body: '  December plan  ' }, now);
    const day = saveMerchantNote(month.notes, month.deletedMerchantNoteIds, {
      kind: 'day', period: '2026-12-09', body: 'Sent Mohamed 20,000 USDT at 3.77',
    }, now + 1000);

    expect(month.notes[0]).toMatchObject({
      id: 'merchant-note:month:2026-12',
      kind: 'month',
      period: '2026-12',
      body: 'December plan',
      createdAt: now,
      updatedAt: now,
    });
    expect(day.notes.find(note => note.kind === 'day')).toMatchObject({
      id: 'merchant-note:day:2026-12-09',
      body: 'Sent Mohamed 20,000 USDT at 3.77',
      createdAt: now + 1000,
    });
    expect(day.notes).toHaveLength(2);
  });

  it('updates the same day instead of creating a duplicate', () => {
    const first = saveMerchantNote([], [], { kind: 'day', period: '2026-12-09', body: 'First line' }, now);
    const second = saveMerchantNote(first.notes, first.deletedMerchantNoteIds, {
      kind: 'day', period: '2026-12-09', body: 'First line\nSecond line',
    }, now + 5000);

    expect(second.notes).toHaveLength(1);
    expect(second.notes[0]).toMatchObject({
      createdAt: now,
      updatedAt: now + 5000,
      body: 'First line\nSecond line',
    });
  });

  it('clearing a note removes it and tombstones the id so it cannot return', () => {
    const created = saveMerchantNote([], [], { kind: 'day', period: '2026-12-09', body: 'Temporary' }, now);
    const cleared = saveMerchantNote(created.notes, created.deletedMerchantNoteIds, {
      kind: 'day', period: '2026-12-09', body: '   ',
    }, now + 1);

    expect(cleared.notes).toHaveLength(0);
    expect(cleared.deletedMerchantNoteIds).toHaveLength(1);
    expect(parseMerchantNoteTombstone(cleared.deletedMerchantNoteIds[0])).toEqual({
      id: 'merchant-note:day:2026-12-09',
      deletedAt: now + 1,
    });
    expect(withoutDeletedMerchantNotes(created.notes, cleared.deletedMerchantNoteIds)).toHaveLength(0);
  });

  it('deleting a note records a tombstone', () => {
    const created = saveMerchantNote([], [], { kind: 'month', period: '2026-12', body: 'Plan' }, now);
    const deleted = deleteMerchantNote(
      created.notes,
      created.deletedMerchantNoteIds,
      'merchant-note:month:2026-12',
      now + 2000,
    );

    expect(deleted.notes).toHaveLength(0);
    expect(deleted.deletedMerchantNoteIds).toHaveLength(1);
    expect(parseMerchantNoteTombstone(deleted.deletedMerchantNoteIds[0])).toEqual({
      id: 'merchant-note:month:2026-12',
      deletedAt: now + 2000,
    });
  });

  it('lets a newer note return after deletion without resurrecting the stale copy', () => {
    const created = saveMerchantNote([], [], { kind: 'day', period: '2026-12-09', body: 'Old note' }, now);
    const deleted = deleteMerchantNote(
      created.notes,
      created.deletedMerchantNoteIds,
      'merchant-note:day:2026-12-09',
      now + 1000,
    );
    const recreated = saveMerchantNote(deleted.notes, deleted.deletedMerchantNoteIds, {
      kind: 'day', period: '2026-12-09', body: 'Recreated note',
    }, now + 2000);
    const tombstones = mergeDeletedMerchantNoteIds(
      deleted.deletedMerchantNoteIds,
      recreated.deletedMerchantNoteIds,
    );

    expect(recreated.notes).toHaveLength(1);
    expect(withoutDeletedMerchantNotes(recreated.notes, tombstones)[0].body).toBe('Recreated note');
    expect(withoutDeletedMerchantNotes(created.notes, tombstones)).toHaveLength(0);
  });

  it('groups day notes by month, newest day first, and keeps the month note separate', () => {
    let notes = saveMerchantNote([], [], { kind: 'month', period: '2026-12', body: 'December plan' }, now).notes;
    notes = saveMerchantNote(notes, [], { kind: 'day', period: '2026-12-08', body: 'Tuesday note' }, now + 1).notes;
    notes = saveMerchantNote(notes, [], { kind: 'day', period: '2026-12-09', body: 'Wednesday note' }, now + 2).notes;
    notes = saveMerchantNote(notes, [], { kind: 'day', period: '2026-11-30', body: 'November note' }, now + 3).notes;

    expect(getMonthNote(notes, '2026-12')?.body).toBe('December plan');
    expect(getDayNotesForMonth(notes, '2026-12').map(note => note.period)).toEqual(['2026-12-09', '2026-12-08']);
    expect(getDayNote(notes, '2026-12-09')?.body).toBe('Wednesday note');
    expect(getNotedDays(notes, '2026-12')).toEqual(new Set(['2026-12-08', '2026-12-09']));
  });

  it('merges by recency so the newest edit wins on both devices', () => {
    const old = saveMerchantNote([], [], { kind: 'day', period: '2026-12-09', body: 'Old text' }, now);
    const latest = saveMerchantNote([], [], { kind: 'day', period: '2026-12-09', body: 'New text' }, now + 5000);
    const merged = mergeMerchantNotesByRecency(old.notes, latest.notes);

    expect(merged).toHaveLength(1);
    expect(merged[0].body).toBe('New text');
  });

  it('unions tombstones and filters deleted notes from a stale copy', () => {
    const note = saveMerchantNote([], [], { kind: 'month', period: '2026-12', body: 'Plan' }, now).notes;
    const tombstones = mergeDeletedMerchantNoteIds(
      [merchantNoteTombstone('merchant-note:month:2026-11', now)],
      [merchantNoteTombstone('merchant-note:month:2026-12', now + 10)],
    );

    expect(tombstones.map(parseMerchantNoteTombstone)).toEqual([
      { id: 'merchant-note:month:2026-11', deletedAt: now },
      { id: 'merchant-note:month:2026-12', deletedAt: now + 10 },
    ]);
    expect(withoutDeletedMerchantNotes(note, tombstones)).toHaveLength(0);
  });

  it('keeps the newest deletion time when tombstones merge', () => {
    const merged = mergeDeletedMerchantNoteIds(
      [merchantNoteTombstone('merchant-note:month:2026-12', now)],
      [merchantNoteTombstone('merchant-note:month:2026-12', now + 5000)],
    );

    expect(merged).toHaveLength(1);
    expect(parseMerchantNoteTombstone(merged[0])).toEqual({
      id: 'merchant-note:month:2026-12',
      deletedAt: now + 5000,
    });
  });

  it('searches Arabic and English note bodies and ignores an empty query', () => {
    let notes = saveMerchantNote([], [], {
      kind: 'day', period: '2026-12-09', body: 'أرسلت لمحمد 20000 USDT على 3.77',
    }, now).notes;
    notes = saveMerchantNote(notes, [], {
      kind: 'day', period: '2026-12-08', body: 'Follow up with Ali about the bank transfer',
    }, now + 1).notes;

    expect(searchMerchantNotes(notes, 'محمد')).toHaveLength(1);
    expect(searchMerchantNotes(notes, 'ALI')).toHaveLength(1);
    expect(searchMerchantNotes(notes, '   ')).toHaveLength(0);
  });

  it('uses local calendar keys rather than UTC dates', () => {
    const localLateNight = new Date(2026, 11, 9, 0, 30, 0);

    expect(dateKey(localLateNight)).toBe('2026-12-09');
    expect(monthKey(localLateNight)).toBe('2026-12');
  });

  it('hydrates notes from a saved tracker state', () => {
    const saved = saveMerchantNote([], [], { kind: 'month', period: '2026-12', body: 'Saved plan' }, now);
    const { state } = buildStateFrom({
      merchantNotes: saved.notes,
      deletedMerchantNoteIds: saved.deletedMerchantNoteIds,
    });

    expect(state.merchantNotes).toEqual(saved.notes);
    expect(state.deletedMerchantNoteIds).toEqual(saved.deletedMerchantNoteIds);
  });

  it('merges notes and tombstones when local and cloud copies meet', () => {
    localStorage.removeItem('tracker_data_cleared');
    const old = saveMerchantNote([], [], { kind: 'day', period: '2026-12-09', body: 'Old text' }, now);
    const latest = saveMerchantNote([], [], { kind: 'day', period: '2026-12-09', body: 'New text' }, now + 5000);
    const merged = mergeLocalAndCloud(
      { merchantNotes: old.notes },
      {
        merchantNotes: latest.notes,
        deletedMerchantNoteIds: [merchantNoteTombstone('merchant-note:month:2026-11', now)],
      },
    );

    expect(merged?.merchantNotes).toHaveLength(1);
    expect(merged?.merchantNotes?.[0].body).toBe('New text');
    expect(merged?.deletedMerchantNoteIds?.some(
      value => parseMerchantNoteTombstone(value).id === 'merchant-note:month:2026-11',
    )).toBe(true);
  });
});
