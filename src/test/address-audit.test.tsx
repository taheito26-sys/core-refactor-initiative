import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { bucketTransfers, summarizeTransfers, topCounterparties, transfersToCsv } from '@/features/exchanges/address-audit';
import { fetchUsedGasFreeAddress } from '@/features/exchanges/address-audit-api';
import { AddressAuditDialog, AddressAuditReport } from '@/features/exchanges/components/AddressAuditReport';
import { parseTrc20Transfers, USDT_TRC20_CONTRACT, type TronTransferRow } from '../../supabase/functions/_shared/tron';

vi.mock('@/lib/i18n', () => ({ useT: () => (key: string) => key }));

const row = (direction: 'in' | 'out', amount: number, at: string, counterparty: string): TronTransferRow => ({
  kind: 'network', direction, asset: 'USDT', amount, status: 'completed', reference: `${direction}-${at}`, counterparty, network: 'TRC20', transfer_time: at, raw: null,
});

const rows = [
  row('in', 100, '2026-12-01T12:00:00', 'A'),
  row('out', 40, '2026-12-02T12:00:00', 'B'),
  row('out', 0.1 + 1, '2026-11-15T12:00:00', 'A'),
];

describe('address audit totals', () => {
  it('adds received and sent with first and last dates', () => {
    expect(summarizeTransfers(rows)).toMatchObject({ received: 100, sent: 41.1, receivedCount: 1, sentCount: 2, largestIn: 100, largestOut: 40, first: '2026-11-15T12:00:00', last: '2026-12-02T12:00:00' });
  });

  it('groups by day, by Sunday week and by month, newest first', () => {
    expect(bucketTransfers(rows, 'day').map((b) => b.key)).toEqual(['2026-12-02', '2026-12-01', '2026-11-15']);
    expect(bucketTransfers(rows, 'week')[0]).toMatchObject({ key: '2026-11-29', received: 100, sent: 40 });
    expect(bucketTransfers(rows, 'month').map((b) => b.key)).toEqual(['2026-12', '2026-11']);
  });

  it('ranks the other addresses and writes a CSV', () => {
    expect(topCounterparties(rows).map((c) => [c.address, c.count])).toEqual([['A', 2], ['B', 1]]);
    expect(transfersToCsv(rows).split('\n')).toHaveLength(4);
  });
});

describe('one transaction paying two addresses', () => {
  const leg = (to: string, value: string) => ({ type: 'Transfer', token_info: { address: USDT_TRC20_CONTRACT }, from: 'Me', to, value, transaction_id: 'tx', block_timestamp: 1_790_000_000_000 });
  const records = [leg('Shop', '10000000'), leg('Fee', '500000')];

  it('keeps each address with its own amount for the audit', () => {
    expect(parseTrc20Transfers(records, 'Me', true).map((r) => [r.counterparty, r.amount])).toEqual([['Shop', 10], ['Fee', 0.5]]);
  });

  it('still adds them together for wallet syncing', () => {
    expect(parseTrc20Transfers(records, 'Me').map((r) => [r.counterparty, r.amount])).toEqual([['Shop', 10.5]]);
  });
});

describe('address audit report', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  const address = USDT_TRC20_CONTRACT;

  it('shows the balance and totals read from the network', async () => {
    const reply = (json: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json) });
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (String(init?.body).includes('getGasFreeAddress')) return reply({ constant_result: [] });
      if (url.includes('triggerconstantcontract')) return reply({ constant_result: [(7_000_000).toString(16)] });
      if (url.includes('/transactions/trc20')) {
        return reply({ data: [{ type: 'Transfer', token_info: { address: USDT_TRC20_CONTRACT }, from: 'TOther', to: address, value: '5000000', transaction_id: 'abc', block_timestamp: 1_790_000_000_000 }] });
      }
      return reply({ data: [{ balance: 3_000_000 }] });
    }));
    render(<QueryClientProvider client={new QueryClient()}><AddressAuditReport address={address} onOpen={() => {}} /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByText('7 USDT')).toBeTruthy());
    expect(screen.getAllByText('+5').length).toBeGreaterThan(0);
  });
});

describe('GasFree address of a wallet', () => {
  afterEach(() => vi.unstubAllGlobals());
  // Read from the controller contract on Tron for the wallet below.
  const wallet = 'TV9h3NkaVfQWo5D7RAYTGJewYnqFvX5Nj9';
  const gasFree = 'TXdLTt6RsMj4z2xiNGd3QGRMWcVTTF9bmN';
  const answer = (history: unknown[]) => vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(url.includes('triggerconstantcontract')
      ? { constant_result: ['000000000000000000000000ed90ad6735b300830d3a4dc16ed40adb793fb963'] }
      : { data: history }),
  })));

  it('is given only when it has been used', async () => {
    answer([{}]);
    expect(await fetchUsedGasFreeAddress(wallet)).toBe(gasFree);
    answer([]);
    expect(await fetchUsedGasFreeAddress(wallet)).toBeNull();
  });
});

describe('address audit window', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('closes on the Close button', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const onClose = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><AddressAuditDialog address={USDT_TRC20_CONTRACT} onOpen={() => {}} onClose={onClose} /></QueryClientProvider>);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /close$/ }));
    expect(onClose).toHaveBeenCalled();
  });
});
