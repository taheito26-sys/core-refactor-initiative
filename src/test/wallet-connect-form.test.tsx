import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const connect = vi.fn(async () => {});
vi.mock('@/features/exchanges/api', () => ({
  connectExchange: connect, disconnectExchange: vi.fn(), syncExchange: vi.fn(async () => ({})),
}));
vi.mock('@/features/exchanges/hooks/useExchangeCredentials', () => ({
  useExchangeCredentials: () => ({ data: [], isLoading: false }), useInvalidateExchangeData: () => () => {},
}));
vi.mock('@/lib/i18n', () => ({ useT: () => (k: string) => k }));

const { ExchangeConnectionsCard } = await import('@/features/exchanges/components/ExchangeConnectionsCard');
const ADDRESS = 'TPcQCzMphLQm8dJe3bAbpB4okLkWVQbrFo';

describe('connecting a watch-only wallet', () => {
  it('uses the address showing in the box even when the phone filled it without a change event', async () => {
    render(<ExchangeConnectionsCard />);
    const box = screen.getAllByPlaceholderText('T...')[0] as HTMLInputElement;
    box.value = ADDRESS;
    fireEvent.click(screen.getAllByText('Connect')[2]);
    await waitFor(() => expect(connect).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'tronlink', apiKey: ADDRESS })));
  });
});
