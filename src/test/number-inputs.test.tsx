import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { cleanNumberText, cleanPastedNumber, installNumberInputRule } from '@/platform/number-inputs';

let remove: () => void;
beforeAll(() => { remove = installNumberInputRule(); });
afterAll(() => remove());

function Field({ onValue, mode }: { onValue: (v: string) => void; mode?: 'decimal' }) {
  const [value, setValue] = useState('');
  return <input aria-label="f" inputMode={mode} value={value} onChange={e => { setValue(e.target.value); onValue(e.target.value); }} />;
}

describe('number fields', () => {
  it('keeps only what belongs to a number', () => {
    expect(cleanNumberText('12a3.4.5 QAR')).toBe('123.45');
    expect(cleanNumberText('٣٫٧٥')).toBe('3.75');
    expect(cleanNumberText('-5-')).toBe('-5');
    expect(cleanNumberText('−15')).toBe('-15');
    expect(cleanNumberText('–١٥')).toBe('-15');
    expect(cleanNumberText('3,75')).toBe('3,75');
    expect(cleanPastedNumber('50,000.25')).toBe('50000.25');
    expect(cleanPastedNumber('3,75')).toBe('3,75');
  });

  it('gives a React field the cleaned value', () => {
    const onValue = vi.fn();
    const field = render(<Field mode="decimal" onValue={onValue} />).getByLabelText('f') as HTMLInputElement;
    fireEvent.input(field, { target: { value: '12abc' } });
    expect(field.value).toBe('12');
    expect(onValue).toHaveBeenLastCalledWith('12');
    fireEvent.input(field, { target: { value: '12x' } });
    expect(field.value).toBe('12');
    expect(onValue).toHaveBeenCalledTimes(1);
  });

  it('leaves text fields alone', () => {
    const field = render(<Field onValue={() => {}} />).getByLabelText('f') as HTMLInputElement;
    fireEvent.input(field, { target: { value: 'Ahmed 2' } });
    expect(field.value).toBe('Ahmed 2');
  });
});
