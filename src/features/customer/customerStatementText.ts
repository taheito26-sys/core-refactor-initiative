/**
 * Text shown to the buyer must never carry the merchant's internal
 * reconciliation references. The portal uses this for statements and for
 * shareable payment receipts, so both hide the same system noise while
 * keeping a real note (such as the payer's name).
 */
const ORDER_REF = /\bORD-[A-Z0-9]+\b/gi;
const CUSTOMER_REPORTED = /\bCustomer-reported(?:\s+payment)?\b/gi;
const CUSTOMER_REPORTED_AR = /أبلغ عنه العميل/g;
const EDGE_PUNCTUATION = /^[\s,;:·•\-–—]+|[\s,;:·•\-–—]+$/g;

export function customerFacingDescription(description: string): string {
  return (description || '')
    .replace(ORDER_REF, '')
    .replace(CUSTOMER_REPORTED, '')
    .replace(CUSTOMER_REPORTED_AR, '')
    .split('·')
    .map(part => part.replace(EDGE_PUNCTUATION, '').trim())
    .filter(Boolean)
    .join(' · ');
}
