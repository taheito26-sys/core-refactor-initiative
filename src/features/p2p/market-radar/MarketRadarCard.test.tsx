import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const offers = [
  { rank: 1, userNo: 's1', advNo: 'a1', nick: 'Al_Rayyan', price: 3.83, available: 6_613, min: 100, max: 25_000, methods: ['Bank Transfer'], monthOrders: 22, monthFinishRate: 1, online: true, active_seconds: 20, last_active_at: null, total_orders: 22, sell_orders: 21, buy_orders: 1, month_sell_orders: 21, month_buy_orders: 1, finish_rate_30d: 1, avg_release_minutes: 4.58, register_days: 408, counterparties: 20, profile_updated_at: new Date().toISOString() },
  { rank: 2, userNo: 's2', advNo: 'a2', nick: 'honeycup', price: 3.83, available: 1_710, min: 6_400, max: 6_549, methods: ['Bank Transfer'], monthOrders: 19, monthFinishRate: 0.95, online: false, active_seconds: 900, last_active_at: null, total_orders: 19, sell_orders: 6, buy_orders: 13, month_sell_orders: 6, month_buy_orders: 13, finish_rate_30d: 0.95, avg_release_minutes: 3.57, register_days: 200, counterparties: 15, profile_updated_at: new Date().toISOString() },
  { rank: 3, userNo: 's3', advNo: 'a3', nick: 'CoinFlowking', price: 3.845, available: 2_618, min: 100, max: 10_000, methods: ['Bank Transfer'], monthOrders: 50, monthFinishRate: 1, online: false, active_seconds: 900, last_active_at: null, total_orders: 50, sell_orders: 9, buy_orders: 41, month_sell_orders: 9, month_buy_orders: 41, finish_rate_30d: 1, avg_release_minutes: 1.28, register_days: 300, counterparties: 30, profile_updated_at: new Date().toISOString() },
  { rank: 4, userNo: 's4', advNo: 'a4', nick: 'BuHamad_Pay', price: 3.846, available: 25_000, min: 5_000, max: 25_000, methods: ['Bank Transfer', 'Fawran'], monthOrders: 48, monthFinishRate: 1, online: true, active_seconds: 10, last_active_at: null, total_orders: 3_086, sell_orders: 40, buy_orders: 8, month_sell_orders: 40, month_buy_orders: 8, finish_rate_30d: 1, avg_release_minutes: 1.29, register_days: 2_129, counterparties: 1_651, profile_updated_at: new Date().toISOString() },
  { rank: 5, userNo: 's5', advNo: 'a5', nick: 'Abdullah', price: 3.848, available: 1_810, min: 100, max: 10_000, methods: ['Bank Transfer'], monthOrders: 85, monthFinishRate: 0.935, online: false, active_seconds: 900, last_active_at: null, total_orders: 85, sell_orders: 55, buy_orders: 30, month_sell_orders: 55, month_buy_orders: 30, finish_rate_30d: 0.935, avg_release_minutes: 26.41, register_days: 500, counterparties: 50, profile_updated_at: new Date().toISOString() },
];

vi.mock('./useMarketRadar', () => ({
  useMarketRadar: () => ({
    scan: { id: 1, market: 'qatar', scanned_at: new Date().toISOString(), lowest: 3.83, rank3: 3.845, rank4: 3.846, rank5: 3.848, median: 3.868, top5Avg: 3.84, depth: 100_000, spreadPct: 2.06, merchantCount: 5 },
    offers,
    history: [
      { ts: Date.now() - 7 * 86_400_000, lowest: 3.82, rank3: 3.835, rank4: 3.836, rank5: 3.838, median: 3.86, top5Avg: 3.83, depth: 90_000, spreadPct: 2.1 },
      { ts: Date.now() - 86_400_000, lowest: 3.825, rank3: 3.84, rank4: 3.841, rank5: 3.843, median: 3.865, top5Avg: 3.835, depth: 95_000, spreadPct: 2.0 },
      { ts: Date.now(), lowest: 3.83, rank3: 3.845, rank4: 3.846, rank5: 3.848, median: 3.868, top5Avg: 3.84, depth: 100_000, spreadPct: 2.06 },
    ],
    merchantDaily: offers.map((offer) => ({ user_no: offer.userNo, day: '2026-12-01', nick: offer.nick, last_price: offer.price, last_available: offer.available, min_price: offer.price, max_price: offer.price, month_orders: offer.monthOrders, total_orders: offer.total_orders, scanned_at: new Date().toISOString() })),
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
}));

vi.mock('@/lib/tracker-backup', () => ({
  getCurrentTrackerState: () => ({
    batches: [{ id: 'b1', ts: Date.now(), source: 'test', note: '', buyPriceQAR: 3.79, initialUSDT: 50_000, revisions: [] }],
    trades: [],
  }),
}));

vi.mock('@/lib/i18n', () => ({
  useT: () => Object.assign((key: string) => key, { lang: 'en', isRTL: false }),
}));

import { MarketRadarCard } from './MarketRadarCard';

describe('MarketRadarCard', () => {
  beforeEach(() => {
    localStorage.setItem('tracker_settings', JSON.stringify({ language: 'en' }));
  });

  it('shows the coach price, ladder and target chips', () => {
    render(<MarketRadarCard />);
    expect(screen.getByText('Price coach')).toBeInTheDocument();
    expect(screen.getAllByText('3.845').length).toBeGreaterThan(0);
    expect(screen.getByText('Top 15 ladder')).toBeInTheDocument();
    expect(screen.getByText('BuHamad_Pay')).toBeInTheDocument();
    expect(screen.getByText('+1.45%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /#3/ }));
    expect(screen.getAllByText('3.844').length).toBeGreaterThan(0);
  });

  it('opens the merchant drawer with profile stats', () => {
    render(<MarketRadarCard />);
    fireEvent.click(screen.getByText('BuHamad_Pay'));
    expect(screen.getByText('All-time orders')).toBeInTheDocument();
    expect(screen.getByText('3,086')).toBeInTheDocument();
    expect(screen.getByText('Open Binance profile')).toBeInTheDocument();
  });
});
