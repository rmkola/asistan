import { toDateStr } from './dates.js';
import type { PaymentMethod, Transaction } from './types.js';

export interface PaymentBalance {
  from: string;
  to: string;
  inflowKurus: number;
  outflowKurus: number;
  netKurus: number;
  inflowByMethod: Partial<Record<PaymentMethod, number>>;
  outflowByMethod: Partial<Record<PaymentMethod, number>>;
  openReceivablesKurus: number;
  openPayablesKurus: number;
}

function withinPeriod(tx: Transaction, from: string, to: string): boolean {
  const day = toDateStr(new Date(tx.occurredAt));
  return day >= from && day <= to;
}

/**
 * Donem ici nakit girisi/cikisi. Veresiye (credit) islemleri nakit akisina girmez.
 * Sabit gider odemeleri nakit cikisina dahildir.
 */
export function computePaymentBalance(
  transactions: Transaction[],
  from: string,
  to: string,
  open?: { receivablesKurus?: number; payablesKurus?: number },
): PaymentBalance {
  let inflowKurus = 0;
  let outflowKurus = 0;
  const inflowByMethod: Partial<Record<PaymentMethod, number>> = {};
  const outflowByMethod: Partial<Record<PaymentMethod, number>> = {};

  for (const tx of transactions) {
    if (tx.isCancelled || tx.method === 'credit') continue;
    if (!withinPeriod(tx, from, to)) continue;
    const signed = (tx.isReversal ? -1 : 1) * tx.amountKurus;

    if (tx.type === 'sale' || tx.type === 'collection') {
      inflowKurus += signed;
      inflowByMethod[tx.method] = (inflowByMethod[tx.method] ?? 0) + signed;
    } else if (tx.type === 'purchase' || tx.type === 'payment' || tx.type === 'expense') {
      outflowKurus += signed;
      outflowByMethod[tx.method] = (outflowByMethod[tx.method] ?? 0) + signed;
    }
  }

  return {
    from,
    to,
    inflowKurus,
    outflowKurus,
    netKurus: inflowKurus - outflowKurus,
    inflowByMethod,
    outflowByMethod,
    openReceivablesKurus: open?.receivablesKurus ?? 0,
    openPayablesKurus: open?.payablesKurus ?? 0,
  };
}
