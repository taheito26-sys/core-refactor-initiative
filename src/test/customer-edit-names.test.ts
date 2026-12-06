import { describe, expect, it } from 'vitest';
import { keepsOwnCustomerNames, seedCustomerNameFields } from '@/features/customers/customer-edit';
import { canonicalizeName } from '@/lib/text-normalize';

const canonical = (...names: string[]) => names.map(canonicalizeName);

describe('seedCustomerNameFields', () => {
  it('shows a legacy Latin name in the English field instead of leaving both blank', () => {
    expect(seedCustomerNameFields({ name: 'Mohamed Al-Damrawy' })).toEqual({
      nameEn: 'Mohamed Al-Damrawy',
      nameAr: '',
    });
  });

  it('shows a legacy Arabic name in the Arabic field', () => {
    expect(seedCustomerNameFields({ name: 'محمد الدمروي' })).toEqual({
      nameEn: '',
      nameAr: 'محمد الدمروي',
    });
  });

  it('keeps the per-language names when they already exist', () => {
    expect(seedCustomerNameFields({ name: 'legacy', nameEn: 'Mohamed Al-Damrawy', nameAr: 'محمد الدمروي' })).toEqual({
      nameEn: 'Mohamed Al-Damrawy',
      nameAr: 'محمد الدمروي',
    });
  });
});

describe('keepsOwnCustomerNames', () => {
  const editing = { name: 'Mohamed Al-Damrawy' };

  it('accepts the record\'s own legacy name, so editing a duplicate is not blocked', () => {
    expect(keepsOwnCustomerNames(editing, canonical('Mohamed Al-Damrawy'))).toBe(true);
  });

  it('accepts any of the record\'s own language names', () => {
    const both = { name: 'legacy', nameEn: 'Mohamed Al-Damrawy', nameAr: 'محمد الدمروي' };
    expect(keepsOwnCustomerNames(both, canonical('محمد الدمروي'))).toBe(true);
  });

  it('rejects a name that is new to the record', () => {
    expect(keepsOwnCustomerNames(editing, canonical('Someone Else'))).toBe(false);
  });

  it('never treats a brand-new customer as keeping an existing name', () => {
    expect(keepsOwnCustomerNames(null, canonical('Mohamed Al-Damrawy'))).toBe(false);
  });
});
