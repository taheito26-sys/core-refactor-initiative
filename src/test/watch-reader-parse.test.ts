import { describe, it, expect } from 'vitest';
import { parseWatchReading } from '../../supabase/functions/read-watch/parse';

describe('parseWatchReading', () => {
  it('reads a plain JSON answer', () => {
    expect(parseWatchReading('{"brand":"Rolex","model":"Cosmograph Daytona","reference":"126500LN","serial_number":""}')).toEqual({
      brand: 'Rolex', model: 'Cosmograph Daytona', reference: '126500LN', serialNumber: '',
    });
  });
  it('accepts a fenced answer and trims whitespace', () => {
    expect(parseWatchReading('```json\n{"brand":" Omega ","model":"Speedmaster","reference":"","serial_number":"A1 2"}\n```')?.brand).toBe('Omega');
  });
  it('returns null when nothing was identified or the answer is not JSON', () => {
    expect(parseWatchReading('{"brand":"","model":"","reference":"123","serial_number":""}')).toBeNull();
    expect(parseWatchReading('I cannot tell')).toBeNull();
    expect(parseWatchReading('{bad')).toBeNull();
  });
});
