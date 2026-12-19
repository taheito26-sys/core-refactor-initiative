import { describe, it, expect } from 'vitest';
import { resolveReference, referenceCandidates, type RefIndex } from './watch-reference';

const index: RefIndex = {
  brands: ['Rolex', 'Omega'],
  refs: {
    '126500ln0001': [0, 'Cosmograph Daytona', '126500LN-0001'],
    '126500ln0002': [0, 'Cosmograph Daytona', '126500LN-0002'],
    '31030425001001': [1, 'Speedmaster', '310.30.42.50.01.001'],
    '999999aa': [[0, 'A', '999999AA'], [1, 'B', '999999AA']] as unknown as [number, string, string],
  },
};

describe('resolveReference', () => {
  it('matches an exact catalogue reference', () => {
    expect(resolveReference('126500LN-0001', index)).toEqual({ brand: 'Rolex', model: 'Cosmograph Daytona', reference: '126500LN-0001' });
  });
  it('matches the short form printed on cards and boxes', () => {
    expect(resolveReference('126500LN', index)).toMatchObject({ brand: 'Rolex', model: 'Cosmograph Daytona', reference: '126500LN' });
    expect(resolveReference('M126500LN', index)?.reference).toBe('126500LN');
  });
  it('finds a reference inside a URL or labelled barcode text', () => {
    expect(resolveReference('https://x.example/watch/126500LN-0001?src=qr', index)?.brand).toBe('Rolex');
    expect(resolveReference('REF: 310.30.42.50.01.001 SN 123', index)).toMatchObject({ brand: 'Omega', model: 'Speedmaster' });
  });
  it('returns null for unknown or ambiguous codes', () => {
    expect(resolveReference('4006381333931', index)).toBeNull();
    expect(resolveReference('12', index)).toBeNull();
  });
  it('lists only candidates that look like codes', () => {
    expect(referenceCandidates('hello world 126500LN')).toContain('126500LN');
    expect(referenceCandidates('hello world')).toEqual([]);
  });
});
