"use client";

import { functionsBaseUrl, supabase, supabaseAnonKey } from "./supabase";

export type Role = "owner" | "manager" | "staff" | "accountant";

export interface Membership {
  id: string;
  tenant_id: string;
  user_id: string;
  role: Role;
  can_cancel_own: boolean;
  max_transaction_kurus: number | null;
  is_active: boolean;
  created_at: string;
}

export interface Tenant {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  tax_number: string | null;
  default_payment_term_days: number;
}

export interface Profile {
  id: string;
  full_name: string | null;
  phone: string | null;
}

export interface AppContext {
  userId: string;
  membership: Membership;
  tenant: Tenant;
  profile: Profile | null;
}

export class ApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

function pgError(error: { message?: string; code?: string } | null): ApiError {
  return new ApiError(error?.message ?? "Beklenmeyen bir hata olustu", error?.code);
}

export function friendlyError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "42501" || (err.message ?? "").includes("row-level security")) return "Bu islem icin yetkiniz yok.";
    return err.message;
  }
  if (err instanceof Error) {
    if (err.message.toLowerCase().includes("fetch")) return "Internet baglantisi yok veya sunucuya ulasilamiyor.";
    return err.message;
  }
  return "Beklenmeyen bir hata olustu";
}

export async function getMyContext(userId: string): Promise<AppContext | null> {
  const { data: mRows, error: mErr } = await supabase
    .from("memberships")
    .select("id, tenant_id, user_id, role, can_cancel_own, max_transaction_kurus, is_active, created_at")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1);
  if (mErr) throw pgError(mErr);
  const membership = (mRows?.[0] as Membership | undefined) ?? null;
  if (!membership) return null;

  const [tRes, pRes] = await Promise.all([
    supabase.from("tenants").select("id, name, phone, address, tax_number, default_payment_term_days").eq("id", membership.tenant_id).maybeSingle(),
    supabase.from("profiles").select("id, full_name, phone").eq("id", userId).maybeSingle(),
  ]);
  if (tRes.error) throw pgError(tRes.error);
  if (!tRes.data) return null;
  return {
    userId,
    membership,
    tenant: tRes.data as Tenant,
    profile: (pRes.data as Profile | null) ?? null,
  };
}

export async function signInWithEmailOtp(email: string) {
  const redirectTo = typeof window !== "undefined" ? `${window.location.origin}/login` : undefined;
  const { error } = await supabase.auth.signInWithOtp({
    email: email.trim(),
    options: { shouldCreateUser: false, ...(redirectTo ? { emailRedirectTo: redirectTo } : {}) },
  });
  if (error) throw pgError(error);
}

export async function verifyEmailOtp(email: string, token: string) {
  const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: token.trim(), type: "email" });
  if (error) throw pgError(error);
}

// ---------- Raporlar ----------
export interface ProfitLossRow {
  from: string;
  to: string;
  net_sales_kurus: number;
  cogs_kurus: number;
  gross_profit_kurus: number;
  fixed_expenses_kurus: number;
  fixed_expenses_confirmed_kurus: number;
  fixed_expenses_estimated_kurus: number;
  variable_expenses_kurus: number;
  net_profit_kurus: number;
  gross_margin_pct: number | null;
  net_margin_pct: number | null;
}

export async function getProfitLoss(tenantId: string, from: string, to: string): Promise<ProfitLossRow> {
  const { data, error } = await supabase.rpc("profit_loss", { p_tenant_id: tenantId, p_from: from, p_to: to });
  if (error) throw pgError(error);
  return data as ProfitLossRow;
}

export interface BalanceRow {
  from: string;
  to: string;
  inflow_kurus: number;
  outflow_kurus: number;
  net_kurus: number;
  inflow_by_method: Record<string, number>;
  outflow_by_method: Record<string, number>;
  open_receivables_kurus: number;
  open_payables_kurus: number;
}

export async function getPaymentBalance(tenantId: string, from: string, to: string): Promise<BalanceRow> {
  const { data, error } = await supabase.rpc("payment_balance", { p_tenant_id: tenantId, p_from: from, p_to: to });
  if (error) throw pgError(error);
  return data as BalanceRow;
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

export async function listDueReceivables(tenantId: string, daysAhead = 7): Promise<DueReceivable[]> {
  const { data, error } = await supabase.rpc("due_receivables", { p_tenant_id: tenantId, p_days_ahead: daysAhead });
  if (error) throw pgError(error);
  return (data ?? []) as DueReceivable[];
}

export interface CustomerBalanceRow {
  cari_id: string;
  name: string;
  type: "customer" | "supplier" | "both";
  phone: string | null;
  address: string | null;
  payment_term_days: number;
  balance_kurus: number;
  last_transaction_at: string | null;
}

export async function listCustomerBalances(tenantId: string): Promise<CustomerBalanceRow[]> {
  const { data, error } = await supabase.rpc("list_customer_balances", { p_tenant_id: tenantId });
  if (error) throw pgError(error);
  return (data ?? []) as CustomerBalanceRow[];
}

export interface TransactionRow {
  id: string;
  tenant_id: string;
  type: string;
  customer_supplier_id: string | null;
  job_id: string | null;
  method: string;
  amount_kurus: number;
  description: string | null;
  occurred_at: string;
  is_cancelled: boolean;
  is_reversal: boolean;
  is_fixed_expense_payment: boolean;
  created_by: string | null;
}

export async function listTransactions(params: {
  tenantId: string;
  from?: string;
  to?: string;
  limit?: number;
  types?: string[];
}): Promise<TransactionRow[]> {
  let q = supabase
    .from("transactions")
    .select(
      "id, tenant_id, type, customer_supplier_id, job_id, method, amount_kurus, description, occurred_at, is_cancelled, is_reversal, is_fixed_expense_payment, created_by",
    )
    .eq("tenant_id", params.tenantId)
    .order("occurred_at", { ascending: false })
    .limit(params.limit ?? 200);
  if (params.from) q = q.gte("occurred_at", `${params.from}T00:00:00`);
  if (params.to) q = q.lte("occurred_at", `${params.to}T23:59:59.999`);
  if (params.types?.length) q = q.in("type", params.types);
  const { data, error } = await q;
  if (error) throw pgError(error);
  return (data ?? []) as TransactionRow[];
}

export interface SaleItemRow {
  id: string;
  transaction_id: string;
  kind: "product" | "service";
  product_service_id: string | null;
  description: string;
  qty: number;
  unit_price_kurus: number;
  unit_cost_kurus: number;
  total_kurus: number;
}

export async function listSaleItemsForRange(tenantId: string, from: string, to: string): Promise<SaleItemRow[]> {
  const { data: txs, error: txErr } = await supabase
    .from("transactions")
    .select("id, is_cancelled, is_reversal")
    .eq("tenant_id", tenantId)
    .eq("type", "sale")
    .eq("is_cancelled", false)
    .gte("occurred_at", `${from}T00:00:00`)
    .lte("occurred_at", `${to}T23:59:59.999`);
  if (txErr) throw pgError(txErr);
  const txList = (txs ?? []) as Array<{ id: string; is_reversal: boolean }>;
  if (!txList.length) return [];
  const ids = txList.map((t) => t.id);
  const { data, error } = await supabase
    .from("transaction_items")
    .select("id, transaction_id, kind, product_service_id, description, qty, unit_price_kurus, unit_cost_kurus, total_kurus")
    .in("transaction_id", ids);
  if (error) throw pgError(error);
  const signById = new Map(txList.map((t) => [t.id, t.is_reversal ? -1 : 1]));
  return ((data ?? []) as SaleItemRow[])
    .map((it) => {
      const s = signById.get(it.transaction_id) ?? 1;
      return { ...it, qty: it.qty * s, total_kurus: it.total_kurus * s };
    })
    .filter((it) => it.qty !== 0);
}

export interface ProductRow {
  id: string;
  kind: "product" | "service";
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

export async function listProducts(tenantId: string): Promise<ProductRow[]> {
  const { data, error } = await supabase
    .from("products_services")
    .select("id, kind, name, unit, cost_price_kurus, sale_price_kurus, avg_cost_kurus, track_stock, stock_qty, min_stock_qty, is_active")
    .eq("tenant_id", tenantId)
    .order("name");
  if (error) throw pgError(error);
  return (data ?? []) as ProductRow[];
}

// ---------- Sabit giderler ----------
export interface FixedExpenseRow {
  id: string;
  name: string;
  category: string;
  amount_kurus: number;
  due_day: number | null;
  notes: string | null;
  is_active: boolean;
}

export interface FixedPeriodRow {
  id: string;
  fixed_expense_id: string;
  period_year: number;
  period_month: number;
  amount_kurus: number;
  status: "draft" | "confirmed";
  note: string | null;
  confirmed_at: string | null;
}

export async function listFixedExpenses(tenantId: string): Promise<FixedExpenseRow[]> {
  const { data, error } = await supabase
    .from("fixed_expenses")
    .select("id, name, category, amount_kurus, due_day, notes, is_active")
    .eq("tenant_id", tenantId)
    .order("name");
  if (error) throw pgError(error);
  return (data ?? []) as FixedExpenseRow[];
}

export async function listFixedPeriods(tenantId: string, year: number, month: number): Promise<FixedPeriodRow[]> {
  const { data, error } = await supabase
    .from("fixed_expense_periods")
    .select("id, fixed_expense_id, period_year, period_month, amount_kurus, status, note, confirmed_at")
    .eq("tenant_id", tenantId)
    .eq("period_year", year)
    .eq("period_month", month);
  if (error) throw pgError(error);
  return (data ?? []) as FixedPeriodRow[];
}

export async function ensureFixedPeriods(tenantId: string, year: number, month: number): Promise<number> {
  const { data, error } = await supabase.rpc("ensure_fixed_expense_periods", { p_tenant_id: tenantId, p_year: year, p_month: month });
  if (error) throw pgError(error);
  return (data as number) ?? 0;
}

export async function updateFixedPeriod(periodId: string, amountKurus: number, note: string | null): Promise<void> {
  const { error } = await supabase.rpc("update_fixed_expense_period", { p_period_id: periodId, p_amount_kurus: amountKurus, p_note: note });
  if (error) throw pgError(error);
}

export async function confirmFixedPeriods(tenantId: string, year: number, month: number, fixedExpenseId: string | null = null): Promise<number> {
  const { data, error } = await supabase.rpc("confirm_fixed_expense_periods", {
    p_tenant_id: tenantId,
    p_year: year,
    p_month: month,
    p_fixed_expense_id: fixedExpenseId,
  });
  if (error) throw pgError(error);
  return (data as number) ?? 0;
}

export async function createFixedExpense(input: {
  tenantId: string;
  userId: string;
  name: string;
  category: string;
  amountKurus: number;
  dueDay: number | null;
  notes?: string;
}): Promise<void> {
  const { error } = await supabase.from("fixed_expenses").insert({
    tenant_id: input.tenantId,
    name: input.name.trim(),
    category: input.category.trim() || "Diger",
    amount_kurus: input.amountKurus,
    due_day: input.dueDay,
    notes: input.notes?.trim() || null,
    created_by: input.userId,
  });
  if (error) throw pgError(error);
}

export async function updateFixedExpense(
  id: string,
  patch: Partial<Pick<FixedExpenseRow, "name" | "category" | "amount_kurus" | "due_day" | "notes" | "is_active">>,
): Promise<void> {
  const { error } = await supabase.from("fixed_expenses").update(patch).eq("id", id);
  if (error) throw pgError(error);
}

// ---------- Ekip / kullanicilar ----------
export interface MemberRow {
  id: string;
  tenant_id: string;
  user_id: string;
  role: Role;
  can_cancel_own: boolean;
  max_transaction_kurus: number | null;
  is_active: boolean;
  created_at: string;
  profile?: { full_name: string | null; phone: string | null } | null;
}

export async function listMembers(tenantId: string): Promise<MemberRow[]> {
  const { data, error } = await supabase
    .from("memberships")
    .select("id, tenant_id, user_id, role, can_cancel_own, max_transaction_kurus, is_active, created_at")
    .eq("tenant_id", tenantId)
    .order("created_at");
  if (error) throw pgError(error);
  const members = (data ?? []) as MemberRow[];
  const ids = members.map((m) => m.user_id);
  if (!ids.length) return members;
  const { data: profiles } = await supabase.from("profiles").select("id, full_name, phone").in("id", ids);
  const map = new Map(((profiles ?? []) as Profile[]).map((p) => [p.id, p]));
  return members.map((m) => ({ ...m, profile: map.get(m.user_id) ? { full_name: map.get(m.user_id)!.full_name, phone: map.get(m.user_id)!.phone } : null }));
}

export async function updateMember(
  id: string,
  patch: Partial<Pick<MemberRow, "role" | "can_cancel_own" | "max_transaction_kurus" | "is_active">>,
): Promise<void> {
  const { error } = await supabase.from("memberships").update(patch).eq("id", id);
  if (error) throw pgError(error);
}

export async function removeMember(id: string): Promise<void> {
  const { error } = await supabase.from("memberships").delete().eq("id", id);
  if (error) throw pgError(error);
}

export interface InviteResponse {
  ok: boolean;
  userId?: string;
  error?: string;
}

export async function inviteMember(input: { email?: string; phone?: string; fullName?: string; role: Role; maxTransactionKurus?: number | null; canCancelOwn?: boolean }): Promise<InviteResponse> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new ApiError("Oturum gerekli");
  const res = await fetch("/api/team/invite", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as InviteResponse;
  if (!res.ok) throw new ApiError(data.error ?? `Davet basarisiz (HTTP ${res.status})`);
  return data;
}

export interface ActivityRow {
  tenant_id: string;
  user_id: string;
  day: string;
  sale_count: number;
  sale_total_kurus: number;
  collection_count: number;
  collection_total_kurus: number;
  expense_count: number;
  cancel_count: number;
}

export async function listUserDailyActivity(tenantId: string, from: string, to: string): Promise<ActivityRow[]> {
  const { data, error } = await supabase
    .from("user_daily_activity")
    .select("tenant_id, user_id, day, sale_count, sale_total_kurus, collection_count, collection_total_kurus, expense_count, cancel_count")
    .eq("tenant_id", tenantId)
    .gte("day", from)
    .lte("day", to)
    .order("day", { ascending: false });
  if (error) throw pgError(error);
  return (data ?? []) as ActivityRow[];
}

export interface AuditRow {
  id: number;
  user_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  summary: string | null;
  created_at: string;
}

export async function listAuditLogs(tenantId: string, limit = 100): Promise<AuditRow[]> {
  const { data, error } = await supabase
    .from("audit_logs")
    .select("id, user_id, action, entity_type, entity_id, summary, created_at")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw pgError(error);
  return (data ?? []) as AuditRow[];
}

export interface JobOverviewRow {
  id: string;
  customer_supplier_id: string | null;
  customer_name: string | null;
  title: string;
  status: string;
  assigned_to: string | null;
  opened_at: string;
  closed_at: string | null;
  labor_kurus: number;
  total_kurus: number;
  paid_kurus: number;
  created_by: string | null;
}

export async function listJobOverview(): Promise<JobOverviewRow[]> {
  const { data, error } = await supabase
    .from("job_overview")
    .select("id, customer_supplier_id, customer_name, title, status, assigned_to, opened_at, closed_at, labor_kurus, total_kurus, paid_kurus, created_by")
    .order("opened_at", { ascending: false })
    .limit(200);
  if (error) throw pgError(error);
  return (data ?? []) as JobOverviewRow[];
}

// ---------- AI kota ----------
export interface QuotaInfo {
  usedToday: number;
  usedMonth: number;
  limits: { daily?: number; monthly?: number };
  remainingTokens: number | null;
  dailyPct: number | null;
  monthlyPct: number | null;
  level: "ok" | "warning" | "exceeded";
  providerQuota?: { provider: string; model: string; remaining_quota: Record<string, unknown> | null; created_at: string } | null;
}

export async function getQuotaInfo(): Promise<QuotaInfo> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new ApiError("Oturum gerekli");
  const res = await fetch(`${functionsBaseUrl}/ai-gateway`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${session.access_token}`, apikey: supabaseAnonKey },
    body: JSON.stringify({ action: "quota" }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(typeof data.error === "string" ? data.error : `Kota alinamadi (HTTP ${res.status})`);
  return data as unknown as QuotaInfo;
}
