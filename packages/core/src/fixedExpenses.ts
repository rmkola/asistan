import { daysInMonth, eachMonth, monthEndStr, monthStartStr } from './dates.js';
import type { FixedExpense, FixedExpensePeriod } from './types.js';

export interface ResolvedFixedAmount {
  amountKurus: number;
  estimated: boolean;
  periodId?: string;
}

/**
 * Bir sabit giderin ilgili ay icin gecerli tutari.
 * - Donem satiri varsa: tutar = satir tutari; taslaksa tahmini.
 * - Yoksa: o aydan onceki son onayli tutar; o da yoksa tanimli tutar; tahmini.
 */
export function resolveFixedExpenseAmount(
  expense: FixedExpense,
  periods: FixedExpensePeriod[],
  year: number,
  month: number,
): ResolvedFixedAmount {
  const own = periods.find(
    (p) => p.fixedExpenseId === expense.id && p.year === year && p.month === month,
  );
  if (own) {
    return { amountKurus: own.amountKurus, estimated: own.status === 'draft', periodId: own.id };
  }

  const previousConfirmed = periods
    .filter(
      (p) =>
        p.fixedExpenseId === expense.id &&
        p.status === 'confirmed' &&
        (p.year < year || (p.year === year && p.month < month)),
    )
    .sort((a, b) => (a.year !== b.year ? b.year - a.year : b.month - a.month))[0];

  return {
    amountKurus: previousConfirmed?.amountKurus ?? expense.amountKurus,
    estimated: true,
  };
}

/** Donem araliginin (from..to) ilgili ay icindeki gun sayisi (kismi ay oranlamasi icin). */
export function overlapDays(year: number, month: number, from: string, to: string): { overlap: number; total: number } {
  const total = daysInMonth(year, month);
  const mStart = monthStartStr(year, month);
  const mEnd = monthEndStr(year, month);
  const start = from > mStart ? from : mStart;
  const end = to < mEnd ? to : mEnd;
  if (end < start) return { overlap: 0, total };
  const startDt = new Date(`${start}T00:00:00Z`);
  const endDt = new Date(`${end}T00:00:00Z`);
  const overlap = Math.round((endDt.getTime() - startDt.getTime()) / 86400000) + 1;
  return { overlap, total };
}

export function prorateFixedAmount(amountKurus: number, year: number, month: number, from: string, to: string): number {
  const { overlap, total } = overlapDays(year, month, from, to);
  if (overlap <= 0) return 0;
  if (overlap >= total) return amountKurus;
  return Math.round((amountKurus * overlap) / total);
}

export interface FixedExpenseRangeResult {
  totalKurus: number;
  confirmedKurus: number;
  estimatedKurus: number;
}

/**
 * Donem araligindaki sabit gider toplami. SQL profit_loss fonksiyonuyla ayni mantik:
 * - Pasif giderler, o ay icin donem satiri varsa dahil edilir.
 * - Kismi ay oranlanir (gun bazli).
 */
export function computeFixedExpensesForRange(
  expenses: FixedExpense[],
  periods: FixedExpensePeriod[],
  from: string,
  to: string,
): FixedExpenseRangeResult {
  let totalKurus = 0;
  let confirmedKurus = 0;
  let estimatedKurus = 0;

  for (const { year, month } of eachMonth(from, to)) {
    for (const expense of expenses) {
      const hasPeriod = periods.some(
        (p) => p.fixedExpenseId === expense.id && p.year === year && p.month === month,
      );
      if (!expense.isActive && !hasPeriod) continue;

      const resolved = resolveFixedExpenseAmount(expense, periods, year, month);
      const prorated = prorateFixedAmount(resolved.amountKurus, year, month, from, to);
      totalKurus += prorated;
      if (resolved.estimated) estimatedKurus += prorated;
      else confirmedKurus += prorated;
    }
  }

  return { totalKurus, confirmedKurus, estimatedKurus };
}

/**
 * Ay basinda eksik donem satirlarini taslak olarak uretir.
 * Tutar: o aydan onceki son onayli tutar; yoksa tanimli tutar.
 */
export function generateDraftPeriods(
  expenses: FixedExpense[],
  existingPeriods: FixedExpensePeriod[],
  year: number,
  month: number,
): FixedExpensePeriod[] {
  const created: FixedExpensePeriod[] = [];
  for (const expense of expenses) {
    if (!expense.isActive) continue;
    const exists = existingPeriods.some(
      (p) => p.fixedExpenseId === expense.id && p.year === year && p.month === month,
    );
    if (exists) continue;

    const previousConfirmed = existingPeriods
      .filter(
        (p) =>
          p.fixedExpenseId === expense.id &&
          p.status === 'confirmed' &&
          (p.year < year || (p.year === year && p.month < month)),
      )
      .sort((a, b) => (a.year !== b.year ? b.year - a.year : b.month - a.month))[0];

    created.push({
      fixedExpenseId: expense.id,
      year,
      month,
      amountKurus: previousConfirmed?.amountKurus ?? expense.amountKurus,
      status: 'draft',
      note: 'Otomatik olusturuldu',
    });
  }
  return created;
}
