/**
 * One rule for every number field in the app: it holds numbers only. A field counts as a number
 * field when it is `type="number"` or has `inputMode` "decimal" or "numeric", so a new one gets the
 * rule by saying which keyboard it wants.
 *
 * Arabic and Persian digits and the Arabic decimal and thousands marks are written as their Latin
 * forms, so every figure reads the same to the code behind the field.
 */

/** The text with everything that is not part of a number taken out. */
export function cleanNumberText(text: string): string {
  const latin = text
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/[٬،]/g, ',')
    .replace(/[−–—]/g, '-');
  let seenPoint = false;
  return latin
    .replace(/[^0-9.,-]/g, '')
    .replace(/(?!^)-/g, '')
    .replace(/\./g, () => (seenPoint ? '' : ((seenPoint = true), '.')));
}

/** Pasted figures with thousands commas, such as 50,000.25, lose the commas. */
export function cleanPastedNumber(text: string): string {
  const cleaned = cleanNumberText(text);
  return /^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(cleaned) ? cleaned.replace(/,/g, '') : cleaned;
}

function isNumberField(target: EventTarget | null): target is HTMLInputElement {
  if (!(target instanceof HTMLInputElement)) return false;
  const mode = target.getAttribute('inputmode');
  return target.type === 'number' || mode === 'decimal' || mode === 'numeric';
}

const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;

function onInput(event: Event) {
  const field = event.target;
  // The browser reports no text for a `type="number"` field it cannot read, so it is left to it.
  if (!isNumberField(field) || field.type === 'number') return;
  const value = field.value;
  const pasted = /insertFrom(Paste|Drop)/.test((event as InputEvent).inputType ?? '');
  const clean = pasted ? cleanPastedNumber(value) : cleanNumberText(value);
  if (clean === value) return;
  const caret = field.selectionStart;
  // The prototype setter leaves React's record of the old value alone, so it still sees the change.
  setNativeValue.call(field, clean);
  if (caret != null) {
    const at = cleanNumberText(value.slice(0, caret)).length;
    field.setSelectionRange(at, at);
  }
}

/** Letters never reach a `type="number"` field, which some browsers would otherwise let through. */
function onBeforeInput(event: Event) {
  const field = event.target;
  const data = (event as InputEvent).data;
  if (data && isNumberField(field) && field.type === 'number' && /\p{L}/u.test(data)) event.preventDefault();
}

/** Listens in the capture phase, so fields are cleaned before React reads them. */
export function installNumberInputRule(): () => void {
  window.addEventListener('input', onInput, true);
  window.addEventListener('beforeinput', onBeforeInput, true);
  return () => {
    window.removeEventListener('input', onInput, true);
    window.removeEventListener('beforeinput', onBeforeInput, true);
  };
}
