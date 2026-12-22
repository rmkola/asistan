export type MemberRole = 'owner' | 'manager' | 'staff' | 'accountant';
export type CariType = 'customer' | 'supplier' | 'both';
export type ItemKind = 'product' | 'service';
export type PaymentMethod = 'cash' | 'bank' | 'pos' | 'credit' | 'other';
export type TransactionType = 'sale' | 'collection' | 'payment' | 'expense' | 'purchase';
export type JobStatus = 'open' | 'in_progress' | 'done' | 'cancelled';
export type PeriodStatus = 'draft' | 'confirmed';

export interface Transaction {
  id: string;
  type: TransactionType;
  method: PaymentMethod;
  amountKurus: number;
  customerId?: string | null;
  jobId?: string | null;
  occurredAt: string;
  isCancelled: boolean;
  isReversal: boolean;
  isFixedExpensePayment?: boolean;
}

export interface TransactionItem {
  kind: ItemKind;
  productServiceId?: string | null;
  description?: string;
  qty: number;
  unitPriceKurus: number;
  unitCostKurus: number;
}

export interface LedgerEntry extends Transaction {
  items?: TransactionItem[];
}

export interface FixedExpense {
  id: string;
  name: string;
  category: string;
  amountKurus: number;
  isActive: boolean;
}

export interface FixedExpensePeriod {
  id?: string;
  fixedExpenseId: string;
  year: number;
  month: number;
  amountKurus: number;
  status: PeriodStatus;
  note?: string | null;
}
