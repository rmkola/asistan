import { toDateStr } from './dates.js';
import { computeFixedExpensesForRange } from './fixedExpenses.js';
import type { FixedExpense, FixedExpensePeriod, LedgerEntry } from './types.js';

export interface ProfitLossResult {
  from: string;
  to: string;
  netSalesKurus: number;
  cogsKurus: number;
  grossProfitKurus: number;
  fixedExpensesKurus: number;
  fixedExpensesConfirmedKurus: number;
  fixedExpensesEstimatedKurus: number;
  variableExpensesKurus: number;
  netProfitKurus: number;
  grossMarginPct: number | null;
  netMarginPct: number | null;
}

function inRange(occurredAt: string, from: string, to: string): boolean {
  const day = toDateStr(new Date(occurredAt));
  return day >= from && day <= to;
}

/**
 * Kar/zarar:
 * Net satis - SMM (satis anindaki ortalama maliyet / iscilik maliyeti) = Brut kar
 * - sabit giderler (aylik donemler, onayli/tahmini, kismi ay oranli)
 * - degisken giderler (is_fixed_expense_payment = false expense islemleri)
 * = Net kar
 */
export function computeProfitLoss(params: {
  from: string;
  to: string;
  entries: LedgerEntry[];
  fixedExpenses?: FixedExpense[];
  periods?: FixedExpensePeriod[];
}): ProfitLossResult {
  const { from, to, entries, fixedExpenses = [], periods = [] } = params;

  let netSalesKurus = 0;
  let cogsKurus = 0;
  let variableExpensesKurus = 0;

  for (const tx of entries) {
    if (tx.isCancelled) continue;
    if (!inRange(tx.occurredAt, from, to)) continue;
    const sign = tx.isReversal ? -1 : 1;

    if (tx.type === 'sale') {
      netSalesKurus += sign * tx.amountKurus;
      for (const item of tx.items ?? []) {
        cogsKurus += sign * Math.round(item.qty * item.unitCostKurus);
      }
    } else if (tx.type === 'expense' && !tx.isFixedExpensePayment) {
      variableExpensesKurus += sign * tx.amountKurus;
    }
  }

  const grossProfitKurus = netSalesKurus - cogsKurus;
  const fixed = computeFixedExpensesForRange(fixedExpenses, periods, from, to);
  const netProfitKurus = grossProfitKurus - fixed.totalKurus - variableExpensesKurus;

  return {
    from,
    to,
    netSalesKurus,
    cogsKurus,
    grossProfitKurus,
    fixedExpensesKurus: fixed.totalKurus,
    fixedExpensesConfirmedKurus: fixed.confirmedKurus,
    fixedExpensesEstimatedKurus: fixed.estimatedKurus,
    variableExpensesKurus,
    netProfitKurus,
    grossMarginPct: netSalesKurus > 0 ? Math.round((grossProfitKurus * 10000) / netSalesKurus) / 100 : null,
    netMarginPct: netSalesKurus > 0 ? Math.round((netProfitKurus * 10000) / netSalesKurus) / 100 : null,
  };
}
