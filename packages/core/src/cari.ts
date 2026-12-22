import type { Transaction } from './types.js';

function sign(tx: Pick<Transaction, 'isReversal'>): number {
  return tx.isReversal ? -1 : 1;
}

/** Tek islemin cari bakiyeye etkisi (kurus). Pozitif: musteri bize borclu. */
export function cariEffect(tx: Transaction): number {
  if (tx.isCancelled || !tx.customerId) return 0;
  let base = 0;
  if (tx.type === 'sale' && tx.method === 'credit') base = tx.amountKurus;
  else if (tx.type === 'purchase' && tx.method === 'credit') base = -tx.amountKurus;
  else if (tx.type === 'collection') base = -tx.amountKurus;
  else if (tx.type === 'payment') base = tx.amountKurus;
  return sign(tx) * base;
}

export function cariBalanceFor(customerId: string, transactions: Transaction[]): number {
  return transactions.reduce((sum, tx) => {
    if (tx.customerId !== customerId) return sum;
    return sum + cariEffect(tx);
  }, 0);
}

export function cariBalances(transactions: Transaction[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const tx of transactions) {
    if (!tx.customerId) continue;
    const effect = cariEffect(tx);
    if (effect === 0) continue;
    map.set(tx.customerId, (map.get(tx.customerId) ?? 0) + effect);
  }
  return map;
}
