import { describe, expect, it } from 'vitest';
import {
  cariBalanceFor,
  cariBalances,
  cariEffect,
  computePaymentBalance,
  type Transaction,
} from '../src/index.js';

function tx(partial: Partial<Transaction> & Pick<Transaction, 'id' | 'type' | 'method' | 'amountKurus'>): Transaction {
  return {
    occurredAt: '2026-03-10T10:00:00.000Z',
    isCancelled: false,
    isReversal: false,
    customerId: 'c1',
    ...partial,
  };
}

describe('cari bakiye', () => {
  it('veresiye satis borc, tahsilat alacagi azaltir', () => {
    const list = [
      tx({ id: '1', type: 'sale', method: 'credit', amountKurus: 50000 }),
      tx({ id: '2', type: 'collection', method: 'cash', amountKurus: 20000 }),
    ];
    expect(cariBalanceFor('c1', list)).toBe(30000);
  });

  it('pesin satis cari bakiyeyi etkilemez', () => {
    expect(cariEffect(tx({ id: '1', type: 'sale', method: 'cash', amountKurus: 50000 }))).toBe(0);
  });

  it('tedarikciye veresiye alis borc, odeme borcu azaltir', () => {
    const list = [
      tx({ id: '1', type: 'purchase', method: 'credit', amountKurus: 100000 }),
      tx({ id: '2', type: 'payment', method: 'bank', amountKurus: 40000 }),
    ];
    expect(cariBalanceFor('c1', list)).toBe(-60000);
  });

  it('ters kayit etkiyi tersine cevirir, iptal edilen islem sayilmaz', () => {
    const list = [
      tx({ id: '1', type: 'sale', method: 'credit', amountKurus: 50000 }),
      tx({ id: '2', type: 'sale', method: 'credit', amountKurus: 50000, isReversal: true }),
      tx({ id: '3', type: 'sale', method: 'credit', amountKurus: 99999, isCancelled: true }),
    ];
    expect(cariBalanceFor('c1', list)).toBe(0);
  });

  it('cari bazinda toplar, diger carileri ayirir', () => {
    const list = [
      tx({ id: '1', type: 'sale', method: 'credit', amountKurus: 5000 }),
      tx({ id: '2', type: 'sale', method: 'credit', amountKurus: 7000, customerId: 'c2' }),
      tx({ id: '3', type: 'collection', method: 'cash', amountKurus: 2000, customerId: 'c2' }),
    ];
    const map = cariBalances(list);
    expect(map.get('c1')).toBe(5000);
    expect(map.get('c2')).toBe(5000);
    expect(map.get('c3')).toBeUndefined();
  });
});

describe('odeme dengesi', () => {
  const list: Transaction[] = [
    tx({ id: '1', type: 'sale', method: 'cash', amountKurus: 40000, occurredAt: '2026-03-02T09:00:00Z' }),
    tx({ id: '2', type: 'sale', method: 'credit', amountKurus: 60000, occurredAt: '2026-03-03T09:00:00Z' }),
    tx({ id: '3', type: 'collection', method: 'pos', amountKurus: 25000, occurredAt: '2026-03-05T09:00:00Z' }),
    tx({ id: '4', type: 'expense', method: 'cash', amountKurus: 5000, occurredAt: '2026-03-06T09:00:00Z' }),
    tx({ id: '5', type: 'expense', method: 'bank', amountKurus: 120000, isFixedExpensePayment: true, occurredAt: '2026-03-07T09:00:00Z' }),
    tx({ id: '6', type: 'payment', method: 'bank', amountKurus: 30000, occurredAt: '2026-03-08T09:00:00Z' }),
    tx({ id: '7', type: 'sale', method: 'cash', amountKurus: 50000, isCancelled: true, occurredAt: '2026-03-09T09:00:00Z' }),
    tx({ id: '8', type: 'collection', method: 'cash', amountKurus: 10000, occurredAt: '2026-04-01T09:00:00Z' }),
  ];

  it('donem ici giris/cikis ve yontem kirilimi', () => {
    const res = computePaymentBalance(list, '2026-03-01', '2026-03-31', { receivablesKurus: 35000, payablesKurus: 60000 });
    expect(res.inflowKurus).toBe(65000);
    expect(res.outflowKurus).toBe(155000);
    expect(res.netKurus).toBe(-90000);
    expect(res.inflowByMethod).toEqual({ cash: 40000, pos: 25000 });
    expect(res.outflowByMethod).toEqual({ cash: 5000, bank: 150000 });
    expect(res.openReceivablesKurus).toBe(35000);
    expect(res.openPayablesKurus).toBe(60000);
  });

  it('ters kayit nakit akisini geri alir', () => {
    const reversed: Transaction[] = [
      tx({ id: '1', type: 'sale', method: 'cash', amountKurus: 40000, occurredAt: '2026-03-02T09:00:00Z' }),
      tx({ id: '2', type: 'sale', method: 'cash', amountKurus: 40000, isReversal: true, occurredAt: '2026-03-03T09:00:00Z' }),
    ];
    const res = computePaymentBalance(reversed, '2026-03-01', '2026-03-31');
    expect(res.inflowKurus).toBe(0);
    expect(res.netKurus).toBe(0);
  });
});
