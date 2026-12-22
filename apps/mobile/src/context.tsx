import { createContext, useContext } from 'react';
import type { Membership, Profile, Tenant } from './lib/api';

export interface AppState {
  userId: string;
  profile: Profile | null;
  tenant: Tenant;
  membership: Membership;
}

export const AppCtx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppCtx);
  if (!ctx) throw new Error('AppCtx bulunamadi');
  return ctx;
}

export const METHOD_LABELS: Record<string, string> = {
  cash: 'Nakit',
  bank: 'Havale/EFT',
  pos: 'Kart/POS',
  credit: 'Veresiye',
  other: 'Diger',
};

export const ROLE_LABELS: Record<string, string> = {
  owner: 'Isletme Sahibi',
  manager: 'Yonetici',
  staff: 'Calisan',
  accountant: 'Muhasebeci',
};

export const INTENT_LABELS: Record<string, string> = {
  create_sale: 'Satis',
  record_collection: 'Tahsilat',
  record_payment: 'Tedarikci Odemesi',
  record_expense: 'Gider',
  create_purchase: 'Alis / Stok Girisi',
  create_customer: 'Yeni Musteri',
  create_job: 'Yeni Is',
  query_customer_balance: 'Cari Bakiye Sorgusu',
  query_stock: 'Stok Sorgusu',
  query_payment_balance: 'Odeme Dengesi',
  set_fixed_expense: 'Sabit Gider',
  add_reminder: 'Hatirlatici',
  unknown: 'Anlasilamadi',
};
