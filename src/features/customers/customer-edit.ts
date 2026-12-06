import type { Customer } from '@/lib/tracker-helpers';
import { customerNameVariants } from '@/lib/tracker-helpers';
import { canonicalizeName } from '@/lib/text-normalize';

/**
 * The English/Arabic edit fields for a saved customer. Older records carry
 * only the legacy `name`, so both fields would otherwise open blank and Save
 * would reject a name that is plainly on screen. Seed whichever language
 * field matches the legacy spelling.
 */
export function seedCustomerNameFields(
  customer: Pick<Customer, 'name' | 'nameEn' | 'nameAr'>,
): { nameEn: string; nameAr: string } {
  const legacy = (customer.name || '').trim();
  const legacyIsArabic = /[\u0600-\u06FF]/.test(legacy);
  return {
    nameEn: customer.nameEn || (legacyIsArabic ? '' : legacy),
    nameAr: customer.nameAr || (legacyIsArabic ? legacy : ''),
  };
}

/**
 * True when every entered name is already one of this record's own names —
 * e.g. opening a buyer that has a duplicate row and changing only their
 * multi-currency flag. Keeping an existing name must not be treated as a
 * collision with that duplicate.
 */
export function keepsOwnCustomerNames(
  editing: Pick<Customer, 'name' | 'nameEn' | 'nameAr'> | null | undefined,
  entered: string[],
): boolean {
  if (!editing || entered.length === 0) return false;
  const own = new Set(customerNameVariants(editing).map(canonicalizeName));
  return entered.every(name => own.has(name));
}
