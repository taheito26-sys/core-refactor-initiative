import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { WatchLookup } from './WatchLookup';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('@/lib/i18n', () => ({ useT: () => ({ isRTL: false }) }));

describe('scan option', () => {
  it('is shown wherever a watch is picked, next to the manual fields', () => {
    render(<WatchLookup />);
    expect(screen.getByRole('button', { name: /scan barcode or reference|مسح الباركود/i })).toBeTruthy();
    expect(screen.getAllByRole('combobox').length).toBeGreaterThanOrEqual(3);
  });
});
