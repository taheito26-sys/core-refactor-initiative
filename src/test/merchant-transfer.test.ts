import { describe, expect, it } from 'vitest';

import { computeFIFO, totalStock, type Batch, type TrackerState } from '@/lib/tracker-helpers';
import { getUsdtTransferBalances } from '@/lib/usdt-transfers';
import { buildMerchantStatements } from '@/features/stock/loan-ledger';
import {
  MerchantTransferError,
  applyMerchantTransfer,
  merchantTransfers,
  undoMerchantTransfer,
} from '@/features/stock/merchant-transfer';

function batch(id: string, ts: number, price: number, qty: number): Batch {
  return { id, ts, source: '', note: '', buyPriceQAR: price, initialUSDT: qty, revisions: [] };
}

function state(): TrackerState {
  return {
    batches: [batch('b1', 1, 3.7, 50000)],
    trades: [],
    usdtTransfers: [],
    cashAccounts: [{
      id: 'cash1',
      name: 'QAR cash',
      type: 'hand',
      currency: 'QAR',
      status: 'active',
      createdAt: 1,
    }],
    cashLedger: [{
      id: 'open1',
      ts: 1,
      type: 'opening',
      accountId: 'cash1',
      direction: 'in',
      amount: 200000,
      currency: 'QAR',
    }],
    cashHistory: [],
    cashQAR: 200000,
  } as unknown as TrackerState;
}

const baseInput = {
  id: 'mtx1',
  merchantName: 'Zack',
  amountUSDT: 8000,
  priceQAR: 3.79,
  cashAccountId: 'cash1',
  ts: 10,
};

describe('merchant transfer: USDT between merchants at cost', () => {
  it('receives USDT as stock at the agreed price and takes the cash out', () => {
    const { state: s, transfer, cashEntry, dismiss } = applyMerchantTransfer(state(), { ...baseInput, direction: 'received' }, 20);
    expect(transfer.kind).toBe('borrow_in');
    expect(transfer.merchantTransfer).toMatchObject({ priceQAR: 3.79, cashEntryId: 'mtx-cash-mtx1' });
    expect(cashEntry).toMatchObject({ direction: 'out', amount: 30320, type: 'merchant_settlement_out' });
    expect(s.cashQAR).toBe(200000 - 30320);
    expect(dismiss).toEqual([]);
    const d = computeFIFO(s.batches, s.trades, s.usdtTransfers);
    expect(totalStock(d)).toBeCloseTo(58000, 6);
    expect(d.batches.find(b => b.id === 'mtx1')?.buyPriceQAR).toBe(3.79);
    expect(d.tradeCalc.size).toBe(0);
    expect(getUsdtTransferBalances(s.usdtTransfers)).toEqual([]);
    expect(buildMerchantStatements(s.usdtTransfers)).toEqual([]);
    expect(merchantTransfers(s)).toHaveLength(1);
  });

  it('sends USDT out at the agreed price, not FIFO cost, and puts the cash in', () => {
    const { state: s, transfer, cashEntry } = applyMerchantTransfer(state(), { ...baseInput, direction: 'sent' }, 20);
    expect(transfer.kind).toBe('lend_out');
    expect(cashEntry).toMatchObject({ direction: 'in', amount: 30320, type: 'merchant_settlement_in' });
    expect(s.cashQAR).toBe(200000 + 30320);
    const d = computeFIFO(s.batches, s.trades, s.usdtTransfers);
    expect(totalStock(d)).toBeCloseTo(42000, 6);
    const calc = d.transferCalc.get('mtx1')!;
    expect(calc.totalCost).toBeCloseTo(30320, 6);
    expect(calc.unitCost).toBeCloseTo(3.79, 9);
    expect(d.tradeCalc.size).toBe(0);
    expect(getUsdtTransferBalances(s.usdtTransfers)).toEqual([]);
  });

  it('refuses to send more USDT than stock on hand', () => {
    expect(() => applyMerchantTransfer(state(), { ...baseInput, direction: 'sent', amountUSDT: 60000 }))
      .toThrow(MerchantTransferError);
  });

  it('dismisses the exchange transfer it replaces', () => {
    const { dismiss } = applyMerchantTransfer(state(), {
      ...baseInput,
      direction: 'received',
      source: { type: 'exchange', exchange: 'binance', transferIds: ['x1'], reference: 'ref' },
    });
    expect(dismiss).toEqual(['x1']);
  });

  it('undoes as one unit: void row, reverse the cash and return the exchange row', () => {
    const { state: s } = applyMerchantTransfer(state(), {
      ...baseInput,
      direction: 'received',
      source: { type: 'exchange', exchange: 'binance', transferIds: ['x1'], reference: 'ref' },
    }, 20);
    const { state: undone, undismiss } = undoMerchantTransfer(s, 'mtx1', 30);
    expect(undone.usdtTransfers?.[0].voided).toBe(true);
    expect(undone.cashQAR).toBe(200000);
    expect(undone.cashLedger).toHaveLength(3);
    expect(undone.cashLedger.at(-1)).toMatchObject({ direction: 'in', amount: 30320, type: 'merchant_adjustment' });
    expect(undismiss).toEqual(['x1']);
    expect(merchantTransfers(undone)).toEqual([]);
    expect(totalStock(computeFIFO(undone.batches, undone.trades, undone.usdtTransfers))).toBeCloseTo(50000, 6);
  });

  it('rejects a transfer that was already recorded', () => {
    const { state: s } = applyMerchantTransfer(state(), { ...baseInput, direction: 'received' });
    expect(() => applyMerchantTransfer(s, { ...baseInput, direction: 'received' })).toThrow(MerchantTransferError);
  });
});
