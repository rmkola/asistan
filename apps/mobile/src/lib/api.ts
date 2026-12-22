import AsyncStorage from '@react-native-async-storage/async-storage';
import { functionsBaseUrl, supabase, supabaseAnonKey } from './supabase';

// ---------------- Tipler ----------------
export type Role = 'owner' | 'manager' | 'staff' | 'accountant';
export type PaymentMethod = 'cash' | 'bank' | 'pos' | 'credit' | 'other';

export interface Membership {
  id: string;
  tenant_id: string;
  role: Role;
  can_cancel_own: boolean;
  max_transaction_kurus: number | null;
  is_active: boolean;
}

export interface Tenant {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  default_payment_term_days: number;
}

export interface Profile {
  id: string;
  full_name: string | null;
  phone: string | null;
}

export interface CustomerBalance {
  cari_id: string;
  name: string;
  type: 'customer' | 'supplier' | 'both';
  phone: string | null;
  address: string | null;
  payment_term_days: number;
  balance_kurus: number;
  last_transaction_at: string | null;
}

export interface Product {
  id: string;
  tenant_id: string;
  kind: 'product' | 'service';
  name: string;
  unit: string;
  cost_price_kurus: number;
  sale_price_kurus: number;
  avg_cost_kurus: number;
  track_stock: boolean;
  stock_qty: number;
  min_stock_qty: number;
  is_active: boolean;
}

export interface Job {
  id: string;
  tenant_id: string;
  customer_supplier_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  title: string;
  description: string | null;
  status: 'open' | 'in_progress' | 'done' | 'cancelled';
  assigned_to: string | null;
  opened_at: string;
  closed_at: string | null;
  labor_kurus: number;
  total_kurus: number;
  paid_kurus: number;
  created_by: string | null;
}

export interface JobItem {
  id: string;
  job_id: string;
  kind: 'product' | 'service';
  product_service_id: string | null;
  description: string;
  qty: number;
  unit_price_kurus: number;
}

export interface TransactionRow {
  id: string;
  tenant_id: string;
  type: 'sale' | 'collection' | 'payment' | 'expense' | 'purchase';
  customer_supplier_id: string | null;
  job_id: string | null;
  method: PaymentMethod;
  amount_kurus: number;
  description: string | null;
  occurred_at: string;
  is_cancelled: boolean;
  is_reversal: boolean;
  is_fixed_expense_payment: boolean;
  created_by: string | null;
}

export interface AssistantMessage {
  id: string;
  direction: 'user' | 'assistant';
  kind: string;
  content: string;
  created_at: string;
}

export interface Schedule {
  id: string;
  tenant_id: string;
  user_id: string;
  morning_briefing_enabled: boolean;
  morning_briefing_time: string;
  evening_summary_enabled: boolean;
  evening_summary_time: string;
  quiet_start: string;
  quiet_end: string;
  payment_balance_alerts: boolean;
  low_stock_alerts: boolean;
  debt_due_alerts: boolean;
  quota_alerts: boolean;
}

export interface BalanceResult {
  inflow_kurus: number;
  outflow_kurus: number;
  net_kurus: number;
  inflow_by_method: Record<string, number>;
  outflow_by_method: Record<string, number>;
  open_receivables_kurus: number;
  open_payables_kurus: number;
}

export interface DueReceivable {
  cari_id: string;
  name: string;
  phone: string | null;
  balance_kurus: number;
  oldest_credit_sale_at: string;
  due_at: string;
  days_overdue: number;
}

export interface NearbyCustomer {
  cari_id: string;
  name: string;
  phone: string | null;
  address: string | null;
  distance_km: number;
  balance_kurus: number;
  last_visit_at: string | null;
  last_sale_at: string | null;
  score: number;
}

export interface FixedExpense {
  id: string;
  name: string;
  category: string;
  amount_kurus: number;
  due_day: number | null;
  is_active: boolean;
}

export interface FixedExpensePeriod {
  id: string;
  fixed_expense_id: string;
  period_year: number;
  period_month: number;
  amount_kurus: number;
  status: 'draft' | 'confirmed';
}

// ---------------- Hata / cevrimdisi kuyruk ----------------
export class OfflineQueuedError extends Error {
  constructor() {
    super('Internet yok. Islem, baglanti gelince otomatik kaydedilmek uzere siraya alindi.');
    this.name = 'OfflineQueuedError';
  }
}

function isNetworkError(error: unknown): boolean {
  if (!error) return false;
  const e = error as { message?: string; code?: string };
  const msg = (e.message ?? '').toLowerCase();
  return (
    e.code === 'network' ||
    msg.includes('network request failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('fetch failed') ||
    msg.includes('load failed') ||
    msg.includes('timeout')
  );
}

function pgError(error: unknown): Error {
  const e = error as { message?: string; code?: string; details?: string };
  if (isNetworkError(error)) return Object.assign(new Error('Internet baglantisi yok.'), { code: 'network' });
  return Object.assign(new Error(e.message ?? 'Beklenmeyen bir hata olustu'), { code: e.code });
}

const QUEUE_KEY = 'asistan_offline_queue_v1';

interface QueueItem {
  id: string;
  fn: string;
  args: Record<string, unknown>;
  label: string;
  createdAt: string;
}

async function readQueue(): Promise<QueueItem[]> {
  const raw = await AsyncStorage.getItem(QUEUE_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as QueueItem[];
  } catch {
    return [];
  }
}

async function writeQueue(items: QueueItem[]): Promise<void> {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(items));
}

export async function getQueueLength(): Promise<number> {
  return (await readQueue()).length;
}

export async function getQueueLabels(): Promise<QueueItem[]> {
  return readQueue();
}

function offlineSafeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Yazma RPC cagrisi. Ag hatasi olursa islem kuyruga alinir ve OfflineQueuedError firlatilir.
 * Postgres/RLS hatalari oldugu gibi firlatilir.
 */
export async function rpcWrite<T = unknown>(fn: string, args: Record<string, unknown>, label: string): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (isNetworkError(error)) {
      const queue = await readQueue();
      queue.push({ id: offlineSafeId(), fn, args, label, createdAt: new Date().toISOString() });
      await writeQueue(queue);
      throw new OfflineQueuedError();
    }
    throw pgError(error);
  }
  return data as T;
}

export async function flushQueue(): Promise<{ flushed: number; failed: number; remaining: number }> {
  const queue = await readQueue();
  if (!queue.length) return { flushed: 0, failed: 0, remaining: 0 };

  let flushed = 0;
  const remaining: QueueItem[] = [];
  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i]!;
    const { error } = await supabase.rpc(item.fn, item.args);
    if (!error) {
      flushed += 1;
      continue;
    }
    if (isNetworkError(error)) {
      remaining.push(...queue.slice(i));
      break;
    }
    // Kalici hata (yetki/veri): kuyruktan cikar, tekrar denemek ise yaramaz
  }
  await writeQueue(remaining);
  return { flushed, failed: queue.length - flushed - remaining.length, remaining: remaining.length };
}

// ---------------- Okuma / oturum ----------------
export async function getMyContext(userId: string): Promise<{ membership: Membership | null; tenant: Tenant | null; profile: Profile | null }> {
  const [mRes, pRes] = await Promise.all([
    supabase
      .from('memberships')
      .select('id, tenant_id, role, can_cancel_own, max_transaction_kurus, is_active')
      .eq('user_id', userId)
      .eq('is_active', true)
      .order('created_at', { ascending: true })
      .limit(1),
    supabase.from('profiles').select('id, full_name, phone').eq('id', userId).maybeSingle(),
  ]);
  if (mRes.error) throw pgError(mRes.error);
  const membership = ((mRes.data ?? [])[0] as Membership | undefined) ?? null;
  const profile = (pRes.data as Profile | null) ?? null;
  if (!membership) return { membership: null, tenant: null, profile };

  const tRes = await supabase
    .from('tenants')
    .select('id, name, phone, address, default_payment_term_days')
    .eq('id', membership.tenant_id)
    .maybeSingle();
  if (tRes.error) throw pgError(tRes.error);
  return { membership, tenant: (tRes.data as Tenant | null) ?? null, profile };
}

export async function createTenant(name: string, fullName?: string): Promise<string> {
  const { data, error } = await supabase.rpc('create_tenant', {
    p_name: name,
    p_full_name: fullName ?? null,
  });
  if (error) throw pgError(error);
  return data as string;
}

export async function updateTenant(id: string, patch: Partial<Pick<Tenant, 'name' | 'phone' | 'address' | 'default_payment_term_days'>>): Promise<void> {
  const { error } = await supabase.from('tenants').update(patch).eq('id', id);
  if (error) throw pgError(error);
}

export async function listCustomers(tenantId: string): Promise<CustomerBalance[]> {
  const { data, error } = await supabase.rpc('list_customer_balances', { p_tenant_id: tenantId });
  if (error) throw pgError(error);
  return (data ?? []) as CustomerBalance[];
}

export async function createCustomer(input: {
  tenantId: string;
  userId: string;
  name: string;
  phone?: string;
  type?: 'customer' | 'supplier' | 'both';
  address?: string;
  paymentTermDays?: number;
}): Promise<string> {
  const { data, error } = await supabase
    .from('customers_suppliers')
    .insert({
      tenant_id: input.tenantId,
      name: input.name.trim(),
      phone: input.phone?.trim() || null,
      type: input.type ?? 'customer',
      address: input.address?.trim() || null,
      payment_term_days: input.paymentTermDays ?? 0,
      created_by: input.userId,
    })
    .select('id')
    .single();
  if (error) throw pgError(error);
  return (data as { id: string }).id;
}

export async function updateCustomerCoords(customerId: string, lat: number, lng: number): Promise<void> {
  const { error } = await supabase.from('customers_suppliers').update({ latitude: lat, longitude: lng }).eq('id', customerId);
  if (error) throw pgError(error);
}

export async function listProducts(tenantId: string): Promise<Product[]> {
  const { data, error } = await supabase
    .from('products_services')
    .select('id, tenant_id, kind, name, unit, cost_price_kurus, sale_price_kurus, avg_cost_kurus, track_stock, stock_qty, min_stock_qty, is_active')
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .order('name');
  if (error) throw pgError(error);
  return (data ?? []) as Product[];
}

export async function createProduct(input: {
  tenantId: string;
  userId: string;
  kind: 'product' | 'service';
  name: string;
  unit?: string;
  costPriceKurus: number;
  salePriceKurus: number;
  trackStock: boolean;
  minStockQty?: number;
}): Promise<string> {
  const { data, error } = await supabase
    .from('products_services')
    .insert({
      tenant_id: input.tenantId,
      kind: input.kind,
      name: input.name.trim(),
      unit: input.unit?.trim() || 'adet',
      cost_price_kurus: input.kind === 'product' ? input.costPriceKurus : Math.max(0, input.costPriceKurus),
      sale_price_kurus: input.salePriceKurus,
      avg_cost_kurus: input.kind === 'product' ? input.costPriceKurus : 0,
      track_stock: input.kind === 'product' ? input.trackStock : false,
      min_stock_qty: input.kind === 'product' ? (input.minStockQty ?? 0) : 0,
      created_by: input.userId,
    })
    .select('id')
    .single();
  if (error) throw pgError(error);
  return (data as { id: string }).id;
}

export async function updateProductPrices(productId: string, patch: { salePriceKurus?: number; costPriceKurus?: number; minStockQty?: number }): Promise<void> {
  const dbPatch: Record<string, unknown> = {};
  if (patch.salePriceKurus != null) dbPatch.sale_price_kurus = patch.salePriceKurus;
  if (patch.costPriceKurus != null) dbPatch.cost_price_kurus = patch.costPriceKurus;
  if (patch.minStockQty != null) dbPatch.min_stock_qty = patch.minStockQty;
  const { error } = await supabase.from('products_services').update(dbPatch).eq('id', productId);
  if (error) throw pgError(error);
}

export async function listLowStock(tenantId: string): Promise<Array<{ id: string; name: string; unit: string; stock_qty: number; min_stock_qty: number }>> {
  const { data, error } = await supabase
    .from('low_stock_products')
    .select('id, name, unit, stock_qty, min_stock_qty')
    .eq('tenant_id', tenantId);
  if (error) throw pgError(error);
  return (data ?? []) as Array<{ id: string; name: string; unit: string; stock_qty: number; min_stock_qty: number }>;
}

export async function listJobs(): Promise<Job[]> {
  const { data, error } = await supabase.from('job_overview').select('*').order('opened_at', { ascending: false }).limit(100);
  if (error) throw pgError(error);
  return (data ?? []) as Job[];
}

export async function listJobItems(jobId: string): Promise<JobItem[]> {
  const { data, error } = await supabase
    .from('job_items')
    .select('id, job_id, kind, product_service_id, description, qty, unit_price_kurus')
    .eq('job_id', jobId)
    .order('created_at');
  if (error) throw pgError(error);
  return (data ?? []) as JobItem[];
}

export async function createJob(input: {
  tenantId: string;
  userId: string;
  customerId: string | null;
  title: string;
  description?: string;
  laborKurus: number;
  dueAt?: string | null;
}): Promise<string> {
  const { data, error } = await supabase
    .from('jobs')
    .insert({
      tenant_id: input.tenantId,
      customer_supplier_id: input.customerId,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      labor_kurus: input.laborKurus,
      assigned_to: input.userId,
      created_by: input.userId,
      due_at: input.dueAt ?? null,
    })
    .select('id')
    .single();
  if (error) throw pgError(error);
  return (data as { id: string }).id;
}

export async function addJobItem(input: {
  tenantId: string;
  userId: string;
  jobId: string;
  kind: 'product' | 'service';
  productServiceId: string | null;
  description: string;
  qty: number;
  unitPriceKurus: number;
}): Promise<void> {
  const { error } = await supabase.from('job_items').insert({
    tenant_id: input.tenantId,
    job_id: input.jobId,
    kind: input.kind,
    product_service_id: input.productServiceId,
    description: input.description,
    qty: input.qty,
    unit_price_kurus: input.unitPriceKurus,
    created_by: input.userId,
  });
  if (error) throw pgError(error);
}

export async function removeJobItem(jobItemId: string): Promise<void> {
  const { error } = await supabase.from('job_items').delete().eq('id', jobItemId);
  if (error) throw pgError(error);
}

export async function updateJobLabor(jobId: string, laborKurus: number): Promise<void> {
  const { error } = await supabase.from('jobs').update({ labor_kurus: laborKurus }).eq('id', jobId);
  if (error) throw pgError(error);
}

export async function updateJobStatus(jobId: string, status: Job['status']): Promise<void> {
  const patch: Record<string, unknown> = { status };
  patch.closed_at = status === 'done' ? new Date().toISOString() : null;
  const { error } = await supabase.from('jobs').update(patch).eq('id', jobId);
  if (error) throw pgError(error);
}

/** Isle ait kalemler + iscilik ile satis kaydi olusturur ve isi tamamlar. */
export async function completeJobWithSale(job: Job, method: PaymentMethod, _userId: string): Promise<string> {
  const items = await listJobItems(job.id);
  const saleItems: Array<Record<string, unknown>> = items.map((it) => ({
    kind: it.kind,
    product_service_id: it.product_service_id,
    description: it.description,
    qty: it.qty,
    unit_price_kurus: it.unit_price_kurus,
  }));
  if (job.labor_kurus > 0) {
    saleItems.push({
      kind: 'service',
      product_service_id: null,
      description: `${job.title} isciligi`,
      qty: 1,
      unit_price_kurus: job.labor_kurus,
    });
  }
  if (!saleItems.length) throw new Error('Bu iste tutar kalemi yok. Iscilik veya parca ekleyin.');

  const txId = await rpcWrite<string>(
    'create_sale',
    {
      p_tenant_id: job.tenant_id,
      p_items: saleItems,
      p_customer_id: job.customer_supplier_id,
      p_method: method,
      p_description: `Is: ${job.title}`,
      p_occurred_at: new Date().toISOString(),
      p_job_id: job.id,
      p_source: 'job',
    },
    `Is satisi: ${job.title}`,
  );
  await updateJobStatus(job.id, 'done');
  return txId;
}

export async function listTransactions(tenantId: string, limit = 100): Promise<TransactionRow[]> {
  const { data, error } = await supabase
    .from('transactions')
    .select('id, tenant_id, type, customer_supplier_id, job_id, method, amount_kurus, description, occurred_at, is_cancelled, is_reversal, is_fixed_expense_payment, created_by')
    .eq('tenant_id', tenantId)
    .order('occurred_at', { ascending: false })
    .limit(limit);
  if (error) throw pgError(error);
  return (data ?? []) as TransactionRow[];
}

export async function cancelTransaction(txId: string): Promise<void> {
  await rpcWrite('cancel_transaction', { p_transaction_id: txId }, 'Islem iptali');
}

export async function getBalance(tenantId: string, from: string, to: string): Promise<BalanceResult> {
  const { data, error } = await supabase.rpc('payment_balance', { p_tenant_id: tenantId, p_from: from, p_to: to });
  if (error) throw pgError(error);
  return data as BalanceResult;
}

export async function listDueReceivables(tenantId: string, daysAhead = 7): Promise<DueReceivable[]> {
  const { data, error } = await supabase.rpc('due_receivables', { p_tenant_id: tenantId, p_days_ahead: daysAhead });
  if (error) throw pgError(error);
  return (data ?? []) as DueReceivable[];
}

export async function listNearby(tenantId: string, lat: number, lng: number, radiusKm = 10): Promise<NearbyCustomer[]> {
  const { data, error } = await supabase.rpc('nearby_customers', {
    p_tenant_id: tenantId,
    p_lat: lat,
    p_lng: lng,
    p_radius_km: radiusKm,
  });
  if (error) throw pgError(error);
  return (data ?? []) as NearbyCustomer[];
}

export async function recordVisit(input: {
  tenantId: string;
  userId: string;
  customerId: string;
  lat: number;
  lng: number;
  note?: string;
}): Promise<void> {
  const { error } = await supabase.from('visits').insert({
    tenant_id: input.tenantId,
    user_id: input.userId,
    customer_supplier_id: input.customerId,
    latitude: input.lat,
    longitude: input.lng,
    note: input.note ?? null,
    source: 'location',
  });
  if (error) throw pgError(error);
}

export async function addReminder(input: { tenantId: string; userId: string; title: string; remindAt: string; note?: string }): Promise<void> {
  const { error } = await supabase.from('reminders').insert({
    tenant_id: input.tenantId,
    user_id: input.userId,
    title: input.title,
    remind_at: input.remindAt,
    note: input.note ?? null,
    created_by: input.userId,
  });
  if (error) throw pgError(error);
}

// ---------------- Sabit giderler ----------------
export async function listFixedExpenses(tenantId: string): Promise<FixedExpense[]> {
  const { data, error } = await supabase
    .from('fixed_expenses')
    .select('id, name, category, amount_kurus, due_day, is_active')
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .order('name');
  if (error) throw pgError(error);
  return (data ?? []) as FixedExpense[];
}

export async function listFixedPeriods(tenantId: string, year: number, month: number): Promise<FixedExpensePeriod[]> {
  const { data, error } = await supabase
    .from('fixed_expense_periods')
    .select('id, fixed_expense_id, period_year, period_month, amount_kurus, status')
    .eq('tenant_id', tenantId)
    .eq('period_year', year)
    .eq('period_month', month);
  if (error) throw pgError(error);
  return (data ?? []) as FixedExpensePeriod[];
}

export async function setFixedExpenseAmount(input: {
  tenantId: string;
  name: string;
  amountKurus: number;
  category?: string;
}): Promise<void> {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  const { data: existing, error: exErr } = await supabase
    .from('fixed_expenses')
    .select('id, name')
    .eq('tenant_id', input.tenantId)
    .ilike('name', input.name.trim())
    .limit(1)
    .maybeSingle();
  if (exErr) throw pgError(exErr);

  let expenseId: string;
  if (existing) {
    expenseId = (existing as { id: string }).id;
    const { error } = await supabase.from('fixed_expenses').update({ amount_kurus: input.amountKurus }).eq('id', expenseId);
    if (error) throw pgError(error);
  } else {
    const { data: created, error } = await supabase
      .from('fixed_expenses')
      .insert({
        tenant_id: input.tenantId,
        name: input.name.trim(),
        category: input.category?.trim() || 'Diger',
        amount_kurus: input.amountKurus,
      })
      .select('id')
      .single();
    if (error) throw pgError(error);
    expenseId = (created as { id: string }).id;
  }

  const { error: ensureErr } = await supabase.rpc('ensure_fixed_expense_periods', {
    p_tenant_id: input.tenantId,
    p_year: year,
    p_month: month,
  });
  if (ensureErr) throw pgError(ensureErr);

  const { data: period, error: pErr } = await supabase
    .from('fixed_expense_periods')
    .select('id')
    .eq('fixed_expense_id', expenseId)
    .eq('period_year', year)
    .eq('period_month', month)
    .single();
  if (pErr) throw pgError(pErr);

  const { error: updErr } = await supabase.rpc('update_fixed_expense_period', {
    p_period_id: (period as { id: string }).id,
    p_amount_kurus: input.amountKurus,
    p_note: 'Asistan komutuyla guncellendi',
  });
  if (updErr) throw pgError(updErr);
}

// ---------------- Asistan mesajlari ve tercihler ----------------
export async function listAssistantMessages(limit = 60): Promise<AssistantMessage[]> {
  const { data, error } = await supabase
    .from('assistant_messages')
    .select('id, direction, kind, content, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw pgError(error);
  return ((data ?? []) as AssistantMessage[]).reverse();
}

export async function insertAssistantMessage(input: {
  tenantId: string;
  userId: string;
  direction: 'user' | 'assistant';
  kind?: string;
  content: string;
}): Promise<void> {
  const { error } = await supabase.from('assistant_messages').insert({
    tenant_id: input.tenantId,
    user_id: input.userId,
    direction: input.direction,
    kind: input.kind ?? 'chat',
    content: input.content,
  });
  if (error) throw pgError(error);
}

export async function getSchedule(tenantId: string, userId: string): Promise<Schedule | null> {
  const { data, error } = await supabase
    .from('assistant_schedules')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw pgError(error);
  return (data as Schedule | null) ?? null;
}

export async function upsertSchedule(tenantId: string, userId: string, patch: Partial<Schedule>): Promise<void> {
  const allowed: Partial<Schedule> = {};
  const keys: Array<keyof Schedule> = [
    'morning_briefing_enabled',
    'morning_briefing_time',
    'evening_summary_enabled',
    'evening_summary_time',
    'quiet_start',
    'quiet_end',
    'payment_balance_alerts',
    'low_stock_alerts',
    'debt_due_alerts',
    'quota_alerts',
  ];
  for (const k of keys) {
    if (patch[k] !== undefined) {
      (allowed as Record<string, unknown>)[k] = patch[k];
    }
  }
  const { error } = await supabase
    .from('assistant_schedules')
    .upsert({ tenant_id: tenantId, user_id: userId, ...allowed }, { onConflict: 'tenant_id,user_id' });
  if (error) throw pgError(error);
}

// ---------------- Harici mesajlar (mail / paylasim) ----------------
export interface ExternalMessage {
  id: string;
  source: 'imap' | 'share' | 'whatsapp_share';
  sender: string | null;
  subject: string | null;
  snippet: string | null;
  summary: string | null;
  received_at: string;
  is_read: boolean;
  matched_customer_supplier_id: string | null;
}

export async function listExternalMessages(limit = 50): Promise<ExternalMessage[]> {
  const { data, error } = await supabase
    .from('external_messages')
    .select('id, source, sender, subject, snippet, summary, received_at, is_read, matched_customer_supplier_id')
    .order('received_at', { ascending: false })
    .limit(limit);
  if (error) throw pgError(error);
  return (data ?? []) as ExternalMessage[];
}

export async function updateExternalMessage(id: string, patch: Partial<Pick<ExternalMessage, 'summary' | 'is_read' | 'matched_customer_supplier_id'>>): Promise<void> {
  const { error } = await supabase.from('external_messages').update(patch).eq('id', id);
  if (error) throw pgError(error);
}

export async function saveSharedMessage(input: { tenantId: string; userId: string; text: string; source?: 'share' | 'whatsapp_share' }): Promise<void> {
  const { error } = await supabase.from('external_messages').insert({
    tenant_id: input.tenantId,
    user_id: input.userId,
    source: input.source ?? 'share',
    external_id: `share-${offlineSafeId()}`,
    sender: 'Paylasim',
    snippet: input.text.slice(0, 1000),
    received_at: new Date().toISOString(),
  });
  if (error) throw pgError(error);
}

export async function callMailSync(action: 'configure' | 'delete' | 'sync', payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('Oturum gerekli');
  const res = await fetch(`${functionsBaseUrl}/mail-sync`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${session.access_token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({ action, ...payload }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : `Mail islemi basarisiz (HTTP ${res.status})`);
  return data;
}

export type IntegrationRow = {
  id: string;
  config: Record<string, unknown>;
  is_active: boolean;
  last_sync_at: string | null;
  last_error: string | null;
};

export async function getMyIntegration(): Promise<IntegrationRow | null> {
  const { data, error } = await supabase
    .from('integrations')
    .select('id, config, is_active, last_sync_at, last_error')
    .eq('provider', 'imap')
    .limit(1)
    .maybeSingle();
  if (error) throw pgError(error);
  return (data as IntegrationRow | null) ?? null;
}
