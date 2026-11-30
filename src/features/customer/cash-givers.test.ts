import { describe, expect, it } from 'vitest';
import { findGiverInNotes, giverAccent, giverPaymentNumbers, GIVER_COLORS, NO_GIVER_COLOR, normalizeGiverText, paymentBucketKey, resolveGiver, typedPaymentNumber, uniquePaymentKeys } from './cash-givers';

describe('findGiverInNotes', () => {
  const givers = ['Hassan', 'Damrawi', 'حسن'];

  it('finds a giver named in a note, in either script', () => {
    expect(findGiverInNotes(['Hassan payment 28'], givers)).toBe('Hassan');
    expect(findGiverInNotes(['حسن دفعة 28'], givers)).toBe('حسن');
  });

  it('ignores case and Arabic diacritics', () => {
    expect(findGiverInNotes(['from DAMRAWI'], givers)).toBe('Damrawi');
    expect(findGiverInNotes(['حَسَن دفعة'], givers)).toBe('حسن');
  });

  it('matches whole words only', () => {
    expect(findGiverInNotes(['Hassanein payment'], givers)).toBeNull();
  });

  it('prefers the longer name when several are mentioned', () => {
    expect(findGiverInNotes(['Ali Hassan'], ['Ali', 'Ali Hassan'])).toBe('Ali Hassan');
  });

  it('returns null when nothing is named', () => {
    expect(findGiverInNotes(['bank transfer', null, undefined], givers)).toBeNull();
    expect(findGiverInNotes(['Hassan'], [])).toBeNull();
  });

  it('searches every note given', () => {
    expect(findGiverInNotes([null, 'merchant note', 'Hassan'], givers)).toBe('Hassan');
  });
});

describe('resolveGiver', () => {
  it('lets an explicit assignment override the notes', () => {
    expect(resolveGiver('Damrawi', ['Hassan payment'], ['Hassan', 'Damrawi'])).toBe('Damrawi');
  });

  it('falls back to the notes, then to nothing', () => {
    expect(resolveGiver(null, ['Hassan payment'], ['Hassan'])).toBe('Hassan');
    expect(resolveGiver('  ', ['x'], ['Hassan'])).toBeNull();
  });
});

describe('giverPaymentNumbers', () => {
  it('counts each giver separately in date order', () => {
    const n = giverPaymentNumbers([
      { key: 'c', date: 300, giver: 'Hassan' },
      { key: 'a', date: 100, giver: 'Hassan' },
      { key: 'b', date: 200, giver: 'Damrawi' },
      { key: 'd', date: 400, giver: 'Damrawi' },
      { key: 'e', date: 500, giver: null },
    ]);
    expect(n.get('a')).toBe(1);
    expect(n.get('c')).toBe(2);
    expect(n.get('b')).toBe(1);
    expect(n.get('d')).toBe(2);
    expect(n.has('e')).toBe(false);
  });

  it('treats spelling variants of one name as the same giver', () => {
    const n = giverPaymentNumbers([
      { key: 'a', date: 1, giver: 'Hassan' },
      { key: 'b', date: 2, giver: 'hassan ' },
    ]);
    expect(n.get('b')).toBe(2);
  });

  it('is stable for payments that share a date', () => {
    const rows = [{ key: 'y', date: 5, giver: 'A' }, { key: 'x', date: 5, giver: 'A' }];
    expect(giverPaymentNumbers(rows).get('x')).toBe(1);
    expect(giverPaymentNumbers([...rows].reverse()).get('x')).toBe(1);
  });
});

describe('normalizeGiverText', () => {
  it('folds alef, ya and ta marbuta variants', () => {
    expect(normalizeGiverText('أحمد')).toBe(normalizeGiverText('احمد'));
    expect(normalizeGiverText('فاطمة')).toBe(normalizeGiverText('فاطمه'));
  });
});

describe('typedPaymentNumber', () => {
  it('reads the number written next to the giver, in either digit script', () => {
    expect(typedPaymentNumber(['حسن دفعة رقم ١٢'], 'حسن')).toBe(12);
    expect(typedPaymentNumber(['دفعه حسن 36'], 'حسن')).toBe(36);
    expect(typedPaymentNumber(['دفعة رقم ١٩ عم حسن'], 'حسن')).toBe(19);
  });

  it('ignores amounts, decimals and notes that do not name the giver', () => {
    expect(typedPaymentNumber(['Note count: 20,000'], 'حسن')).toBeNull();
    expect(typedPaymentNumber(['حسن 19000 فيهم 12000'], 'حسن')).toBeNull();
    expect(typedPaymentNumber(['حسن 1.5'], 'حسن')).toBeNull();
    expect(typedPaymentNumber(['دفعة رقم 12'], 'حسن')).toBeNull();
    expect(typedPaymentNumber(['حسن'], 'حسن')).toBeNull();
  });

  it('refuses an ambiguous note and needs a giver', () => {
    expect(typedPaymentNumber(['حسن 12 و 13'], 'حسن')).toBeNull();
    expect(typedPaymentNumber(['حسن 12'], null)).toBeNull();
  });
});

describe('giverPaymentNumbers with numbers typed in notes', () => {
  const row = (key: string, date: number, typed: number | null) => ({ key, date, giver: 'حسن', typed });

  it('uses the typed number and lets an unnumbered payment fill the gap the buyer left', () => {
    const rows = [
      row('s10', 10, 11), row('s11', 11, null), row('s12', 12, 12), row('s13', 13, 13),
      row('s14', 14, 14), row('s16', 16, 15), row('s17', 17, 16), row('s18', 18, 19), row('s19', 19, 20),
    ];
    const n = giverPaymentNumbers(rows);
    expect(n.get('s12')).toBe(12);
    expect(n.get('s13')).toBe(13);
    expect(n.get('s18')).toBe(19);
    expect(n.get('s11')).toBe(17);
  });

  it('numbers a new payment after the highest run, not into an old gap', () => {
    const typed = [...Array(16).keys()].map(i => row(`t${i + 1}`, i + 1, i + 1));
    const later = [19, 20, 21].map((t, i) => row(`u${t}`, 30 + i, t));
    const n = giverPaymentNumbers([...typed, ...later, row('new1', 100, null), row('new2', 101, null)]);
    expect(n.get('new1')).toBe(22);
    expect(n.get('new2')).toBe(23);
  });

  it('is unchanged for a giver whose notes carry no numbers', () => {
    const n = giverPaymentNumbers([row('b', 2, null), row('a', 1, null), row('c', 3, null)]);
    expect([n.get('a'), n.get('b'), n.get('c')]).toEqual([1, 2, 3]);
  });

  it('does not let an old unnumbered payment take the number a newer one should have', () => {
    // الدمراوي: notes numbered 1 to 6, an older payment tagged by hand, and a new one logged today.
    const row2 = (key: string, date: number, typed: number | null) => ({ key, date, giver: 'الدمراوي', typed });
    const numbered = [1, 2, 3, 4, 5, 6].map(n => row2(`n${n}`, 20 + n, n));
    const n = giverPaymentNumbers([row2('old', 5, null), ...numbered, row2('new1', 100, null), row2('new2', 101, null)]);
    expect(n.has('old')).toBe(false);
    expect(n.get('new1')).toBe(7);
    expect(n.get('new2')).toBe(8);
  });

  it('keeps each giver separate', () => {
    const n = giverPaymentNumbers([
      { key: 'h', date: 1, giver: 'حسن', typed: 5 },
      { key: 'd', date: 2, giver: 'الدمراوي', typed: null },
    ]);
    expect(n.get('h')).toBe(5);
    expect(n.get('d')).toBe(1);
  });
});

describe('uniquePaymentKeys', () => {
  it('keeps two same-amount same-day payments apart', () => {
    const rows = uniquePaymentKeys([
      { currency: 'QAR', date: 1, amount: 17500 },
      { currency: 'QAR', date: 1, amount: 40000 },
      { currency: 'QAR', date: 1, amount: 17500 },
    ]);
    expect(rows.map(r => r.key)).toEqual(['QAR:1:17500', 'QAR:1:40000', 'QAR:1:17500#2']);
    expect(rows.map(r => r.base)).toEqual(['QAR:1:17500', 'QAR:1:40000', 'QAR:1:17500']);
    expect(new Set(rows.map(r => r.key)).size).toBe(3);
  });
});

describe('paymentBucketKey', () => {
  it('matches a claim ISO timestamp with the statement row milliseconds', () => {
    const ts = Date.UTC(2026, 10, 30, 12, 0, 0);
    expect(paymentBucketKey('QAR', new Date(ts).toISOString(), 50_000)).toBe(paymentBucketKey('QAR', ts, 50_000));
  });

  it('matches the exact key the payment list uses to find an accepted claim', () => {
    const ts = Date.UTC(2026, 10, 30, 12, 0, 0);
    const [row] = uniquePaymentKeys([{ currency: 'QAR', date: ts, amount: 50_000 }]);
    expect(paymentBucketKey('QAR', new Date(ts).toISOString(), 50_000)).toBe(row.base);
  });

  it('uses the same rounded amount the statement prints', () => {
    const ts = Date.UTC(2026, 10, 30, 12, 0, 0);
    expect(paymentBucketKey('QAR', ts, 50_000.4)).toBe(paymentBucketKey('QAR', ts, 50_000));
  });
});

describe('giverAccent', () => {
  const names = ['Hassan', 'Damrawi'];
  it('gives each person their own colour and keeps it for every payment', () => {
    expect(giverAccent('Hassan', names)).toBe(giverAccent('hassan', names));
    expect(giverAccent('Hassan', names)).not.toBe(giverAccent('Damrawi', names));
  });
  it('does not change when payments or other people come and go', () => {
    expect(giverAccent('Damrawi', names)).toBe(giverAccent('Damrawi', [...names, 'Saeed']));
  });
  it('uses a separate colour for payments with no giver and never the waiting red', () => {
    expect(giverAccent(null, names)).toBe(NO_GIVER_COLOR);
    expect(GIVER_COLORS).not.toContain(NO_GIVER_COLOR);
    expect(GIVER_COLORS).not.toContain('#e11d48');
  });
  it('colours a person missing from the list steadily', () => {
    expect(giverAccent('Newcomer', names)).toBe(giverAccent('Newcomer', names));
  });
});
