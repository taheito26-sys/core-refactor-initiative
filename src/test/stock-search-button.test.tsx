import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { OrdersV2SearchBar } from '@/features/orders/v2/OrdersV2';

afterEach(cleanup);

describe('search button', () => {
  it('sends what is in the box even when no change event arrived', () => {
    const onChange = vi.fn();
    render(<OrdersV2SearchBar value="" onChange={onChange} placeholder="find" searchLabel="Search" />);
    (screen.getByPlaceholderText('find') as HTMLInputElement).value = 'TFilledSilently';
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(onChange).toHaveBeenCalledWith('TFilledSilently');
  });

  it('is left out where no label is given', () => {
    render(<OrdersV2SearchBar value="" onChange={() => {}} placeholder="find" />);
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
  });
});
