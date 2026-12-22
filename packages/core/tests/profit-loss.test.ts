import { describe, expect, it } from 'vitest';
import {
  computeFixedExpensesForRange,
  computeProfitLoss,
  generateDraftPeriods,
  overlapDays,
  prorateFixedAmount,
  resolveFixedExpenseAmount,
  type FixedExpense,
  type FixedExpensePeriod,
  type LedgerEntry,
} from '../src/index.js';

const kira: FixedExpense = { id: 'f1', name: 'Kira', category: 'Kira', amountKurus: 1000000, isActive: true };
const internet: FixedExpense = { id: 'f2', name: 'Internet', category: 'Abonelik', amountKurus: 60000, isActive: true };
const eski: FixedExpense = { id: 'f3', name: 'Eski', category: 'Diger', amountKurus: 5000, isActive: false };

const periods: FixedExpensePeriod[] = [
  { id: 'p1', fixedExpenseId: 'f1', year: 2026, month: 1, amountKurus: 1000000, status: 'confirmed' },
  { id: 'p2', fixedExpenseId: 'f1', year: 2026, month: 2, amountKurus: 1200000, status: 'confirmed' },
  { id: 'p3', fixedExpenseId: 'f1', year: 2026, month: 3, amountKurus: 1200000, status: 'draft' },
  { id: 'p4', fixedExpenseId: 'f2', year: 2026, month: 2, amountKurus: 60000, status: 'confirmed' },
  { id: 'p5', fixedExpenseId: 'f3', year: 2026, month: 2, amountKurus: 5000, status: 'confirmed' },
];

describe('sabit gider donem cozumleme', () => {
  it('onayli donem satiri kesin tutar verir', () => {
    expect(resolveFixedExpenseAmount(kira, periods, 2026, 2)).toEqual({ amountKurus: 1200000, estimated: false, periodId: 'p2' });
  });

  it('taslak donem satiri tahmini isaretler', () => {
    expect(resolveFixedExpenseAmount(kira, periods, 2026, 3)).toEqual({ amountKurus: 1200000, estimated: true, periodId: 'p3' });
  });

  it('satir yoksa onceki son onayli tutari tahmini olarak kullanir', () => {
    expect(resolveFixedExpenseAmount(kira, periods, 2026, 4)).toEqual({ amountKurus: 1200000, estimated: true, periodId: undefined });
  });

  it('onceki onayli yoksa tanimli tutara duser', () => {
    expect(resolveFixedExpenseAmount(internet, periods, 2026, 3).amountKurus).toBe(60000);
    expect(resolveFixedExpenseAmount(internet, periods, 2026, 1).amountKurus).toBe(60000);
    expect(resolveFixedExpenseAmount(internet, periods, 2026, 1).estimated).toBe(true);
  });
});

describe('kismi ay oranlama', () => {
  it('tam ay tutarin aynisini verir', () => {
    expect(prorateFixedAmount(1000000, 2026, 2, '2026-02-01', '2026-02-28')).toBe(1000000);
  });

  it('ayin ilk 14 gunu subat 2026 (28 gun) yarisini verir', () => {
    expect(overlapDays(2026, 2, '2026-02-01', '2026-02-14')).toEqual({ overlap: 14, total: 28 });
    expect(prorateFixedAmount(1000000, 2026, 2, '2026-02-01', '2026-02-14')).toBe(500000);
  });

  it('aralik ayi disindaysa sifir dondurur', () => {
    expect(prorateFixedAmount(1000000, 2026, 2, '2026-03-01', '2026-03-31')).toBe(0);
  });

  it('gunluk kesirli tutari yuvarlar', () => {
    expect(prorateFixedAmount(1000000, 2026, 3, '2026-03-01', '2026-03-10')).toBe(Math.round((1000000 * 10) / 31));
  });
});

describe('aralik sabit gider toplami', () => {
  it('onayli ve tahmini ayirir, pasif gideri sadece donemi varsa dahil eder', () => {
    const res = computeFixedExpensesForRange([kira, internet, eski], periods, '2026-02-01', '2026-02-28');
    // kira 1.200.000 onayli + internet 60.000 onayli + eski 5.000 onayli
    expect(res).toEqual({ totalKurus: 1265000, confirmedKurus: 1265000, estimatedKurus: 0 });
  });

  it('mart ayinda kira taslak (tahmini), internet satirsiz (tanimli tutar, tahmini)', () => {
    const res = computeFixedExpensesForRange([kira, internet, eski], periods, '2026-03-01', '2026-03-31');
    expect(res.totalKurus).toBe(1200000 + 60000);
    expect(res.confirmedKurus).toBe(0);
    expect(res.estimatedKurus).toBe(1260000);
  });

  it('ay ortasi aralikta oranlar', () => {
    const res = computeFixedExpensesForRange([kira], periods, '2026-02-01', '2026-02-14');
    expect(res.totalKurus).toBe(600000);
  });
});

describe('taslak donem uretimi', () => {
  it('sadece aktif ve eksik olanlar icin taslak uretir, onceki onayli tutari kopyalar', () => {
    const created = generateDraftPeriods([kira, internet], periods, 2026, 4);
    expect(created).toHaveLength(2);
    const k = created.find((p) => p.fixedExpenseId === 'f1');
    const i = created.find((p) => p.fixedExpenseId === 'f2');
    expect(k).toMatchObject({ amountKurus: 1200000, status: 'draft' });
    expect(i).toMatchObject({ amountKurus: 60000, status: 'draft' });
  });

  it('mevcut donem varsa tekrar uretmez', () => {
    const created = generateDraftPeriods([kira, internet], periods, 2026, 3);
    expect(created.map((p) => p.fixedExpenseId)).toEqual(['f2']);
  });
});

function entry(partial: Partial<LedgerEntry> & Pick<LedgerEntry, 'id' | 'type' | 'method' | 'amountKurus'>): LedgerEntry {
  return {
    occurredAt: '2026-03-05T10:00:00.000Z',
    isCancelled: false,
    isReversal: false,
    ...partial,
  };
}

describe('kar/zarar raporu', () => {
  const entries: LedgerEntry[] = [
    entry({
      id: 't1', type: 'sale', method: 'cash', amountKurus: 50000,
      items: [
        { kind: 'product', qty: 2, unitPriceKurus: 25000, unitCostKurus: 15000 },
      ],
    }),
    entry({
      id: 't2', type: 'sale', method: 'credit', amountKurus: 30000,
      items: [
        { kind: 'service', qty: 1, unitPriceKurus: 30000, unitCostKurus: 8000 },
      ],
    }),
    entry({ id: 't3', type: 'sale', method: 'credit', amountKurus: 10000, isReversal: true }),
    entry({ id: 't4', type: 'expense', method: 'cash', amountKurus: 2000 }),
    entry({ id: 't5', type: 'expense', method: 'bank', amountKurus: 1260000, isFixedExpensePayment: true }),
    entry({ id: 't6', type: 'collection', method: 'cash', amountKurus: 99999 }),
    entry({ id: 't7', type: 'sale', method: 'cash', amountKurus: 77777, isCancelled: true }),
    entry({ id: 't8', type: 'sale', method: 'cash', amountKurus: 88888, occurredAt: '2026-04-02T10:00:00.000Z' }),
  ];

  it('mart 2026: net satis - SMM = brut kar; sabit + degisken giderler dusulur', () => {
    const res = computeProfitLoss({ from: '2026-03-01', to: '2026-03-31', entries, fixedExpenses: [kira, internet], periods });
    // net satis: 50000 + 30000 - 10000 = 70000
    // SMM: 2*15000 + 8000 = 38000
    expect(res.netSalesKurus).toBe(70000);
    expect(res.cogsKurus).toBe(38000);
    expect(res.grossProfitKurus).toBe(32000);
    // sabit: kira taslak 1200000 (tahmini) + internet 60000 (tahmini)
    expect(res.fixedExpensesKurus).toBe(1260000);
    expect(res.fixedExpensesEstimatedKurus).toBe(1260000);
    expect(res.fixedExpensesConfirmedKurus).toBe(0);
    // degisken: 2000 (sabit gider odemesi t5 haric)
    expect(res.variableExpensesKurus).toBe(2000);
    expect(res.netProfitKurus).toBe(32000 - 1260000 - 2000);
    expect(res.grossMarginPct).toBe(Math.round((32000 * 10000) / 70000) / 100);
  });

  it('satis yoksa marj null, sabit giderler yine dusulur', () => {
    const res = computeProfitLoss({ from: '2026-04-01', to: '2026-04-30', entries: [], fixedExpenses: [internet], periods });
    expect(res.netSalesKurus).toBe(0);
    expect(res.netProfitKurus).toBe(-60000);
    expect(res.grossMarginPct).toBeNull();
    expect(res.netMarginPct).toBeNull();
  });

  it('onayli subat doneminde tahmini tutar sifir olur', () => {
    const res = computeProfitLoss({ from: '2026-02-01', to: '2026-02-28', entries: [], fixedExpenses: [kira, internet], periods });
    expect(res.fixedExpensesKurus).toBe(1260000);
    expect(res.fixedExpensesConfirmedKurus).toBe(1260000);
    expect(res.fixedExpensesEstimatedKurus).toBe(0);
  });
});
