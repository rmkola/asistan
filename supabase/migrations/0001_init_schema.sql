-- =====================================================================
-- Asistan - 0001: Cekirdek sema
-- Para birimi: kuruş (bigint). Stok miktari: numeric(14,3). Birim maliyet: numeric(16,4) kuruş.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- enum tipleri ----------
create type public.member_role as enum ('owner', 'manager', 'staff', 'accountant');
create type public.cari_type as enum ('customer', 'supplier', 'both');
create type public.item_kind as enum ('product', 'service');
create type public.stock_movement_type as enum ('in', 'out', 'adjustment');
create type public.transaction_type as enum ('sale', 'collection', 'payment', 'expense', 'purchase');
create type public.payment_method as enum ('cash', 'bank', 'pos', 'credit', 'other');
create type public.job_status as enum ('open', 'in_progress', 'done', 'cancelled');
create type public.period_status as enum ('draft', 'confirmed');
create type public.expense_category_kind as enum ('fixed', 'variable');
create type public.assistant_message_kind as enum ('briefing', 'alert', 'chat', 'summary', 'suggestion');
create type public.integration_provider as enum ('imap');
create type public.external_message_source as enum ('imap', 'share', 'whatsapp_share');
create type public.visit_source as enum ('location', 'manual');

-- ---------- genel yardimci: updated_at ----------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- =====================================================================
-- Isletme (tenant) ve kullanicilar
-- =====================================================================
create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_user_id uuid references auth.users(id) on delete set null,
  phone text,
  address text,
  tax_number text,
  default_payment_term_days integer not null default 0 check (default_payment_term_days >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text,
  device_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.member_role not null default 'staff',
  -- alt kullanici yetkileri
  can_cancel_own boolean not null default false,
  max_transaction_kurus bigint check (max_transaction_kurus is null or max_transaction_kurus > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);
create index memberships_user_idx on public.memberships(user_id);
create index memberships_tenant_idx on public.memberships(tenant_id);

-- =====================================================================
-- Cari (musteri / tedarikci)
-- =====================================================================
create table public.customers_suppliers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  type public.cari_type not null default 'customer',
  phone text,
  email text,
  address text,
  latitude double precision check (latitude is null or (latitude between -90 and 90)),
  longitude double precision check (longitude is null or (longitude between -180 and 180)),
  payment_term_days integer not null default 0 check (payment_term_days >= 0),
  notes text,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cari_coords_both_or_none check ((latitude is null) = (longitude is null))
);
create index cari_tenant_name_idx on public.customers_suppliers(tenant_id, lower(name));
create index cari_tenant_phone_idx on public.customers_suppliers(tenant_id, phone);

-- =====================================================================
-- Urun / hizmet kartlari ve stok
-- avg_cost_kurus: agirlikli ortalama birim maliyet (kuruş)
-- =====================================================================
create table public.products_services (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind public.item_kind not null default 'product',
  name text not null,
  unit text not null default 'adet',
  barcode text,
  -- urun icin alis fiyati; hizmet icin iscilik maliyeti (maliyet alani)
  cost_price_kurus numeric(16,4) not null default 0 check (cost_price_kurus >= 0),
  sale_price_kurus bigint not null default 0 check (sale_price_kurus >= 0),
  avg_cost_kurus numeric(16,4) not null default 0 check (avg_cost_kurus >= 0),
  track_stock boolean not null default true,
  stock_qty numeric(14,3) not null default 0,
  min_stock_qty numeric(14,3) not null default 0,
  is_active boolean not null default true,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hizmet_stok_tutmaz check (kind = 'product' or (track_stock = false and stock_qty = 0))
);
create index products_tenant_name_idx on public.products_services(tenant_id, lower(name));
create index products_low_stock_idx on public.products_services(tenant_id) where is_active and track_stock;

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  product_id uuid not null references public.products_services(id) on delete restrict,
  movement_type public.stock_movement_type not null,
  -- giris pozitif, cikis negatif isaretli miktar
  qty numeric(14,3) not null,
  unit_cost_kurus numeric(16,4),
  total_cost_kurus bigint,
  ref_type text,
  ref_id uuid,
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index stock_movements_tenant_product_idx on public.stock_movements(tenant_id, product_id, created_at desc);
create index stock_movements_ref_idx on public.stock_movements(ref_type, ref_id);

-- =====================================================================
-- Is / gorev (usta isi takibi)
-- =====================================================================
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  customer_supplier_id uuid references public.customers_suppliers(id) on delete set null,
  title text not null,
  description text,
  status public.job_status not null default 'open',
  assigned_to uuid references auth.users(id) on delete set null,
  opened_at timestamptz not null default now(),
  due_at timestamptz,
  closed_at timestamptz,
  labor_kurus bigint not null default 0 check (labor_kurus >= 0),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index jobs_tenant_status_idx on public.jobs(tenant_id, status, opened_at desc);
create index jobs_assigned_idx on public.jobs(tenant_id, assigned_to, status);

create table public.job_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  kind public.item_kind not null,
  product_service_id uuid references public.products_services(id) on delete set null,
  description text not null,
  qty numeric(14,3) not null default 1 check (qty > 0),
  unit_price_kurus bigint not null default 0 check (unit_price_kurus >= 0),
  unit_cost_kurus numeric(16,4),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index job_items_job_idx on public.job_items(job_id);

-- =====================================================================
-- Islemler (append-only ledger; iptal = ters kayit)
-- =====================================================================
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  type public.transaction_type not null,
  customer_supplier_id uuid references public.customers_suppliers(id) on delete restrict,
  job_id uuid references public.jobs(id) on delete set null,
  method public.payment_method not null default 'cash',
  amount_kurus bigint not null check (amount_kurus > 0),
  description text,
  occurred_at timestamptz not null default now(),
  -- sabit gider odemesi ise kar/zarar raporunda degisken gider olarak sayilmaz
  is_fixed_expense_payment boolean not null default false,
  -- iptal ve ters kayit alanlari
  is_cancelled boolean not null default false,
  cancelled_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  is_reversal boolean not null default false,
  reverses_id uuid references public.transactions(id) on delete restrict,
  -- onay / kaynak izi
  source text not null default 'manual',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint sale_collection_needs_cari check (
    type not in ('sale', 'collection', 'payment') or customer_supplier_id is not null
  ),
  constraint reversal_links check (
    (is_reversal = false and reverses_id is null) or (is_reversal = true and reverses_id is not null)
  )
);
create index transactions_tenant_date_idx on public.transactions(tenant_id, occurred_at desc);
create index transactions_cari_idx on public.transactions(tenant_id, customer_supplier_id, occurred_at);
create index transactions_job_idx on public.transactions(job_id) where job_id is not null;
create index transactions_type_idx on public.transactions(tenant_id, type, occurred_at);

create table public.transaction_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  kind public.item_kind not null,
  product_service_id uuid references public.products_services(id) on delete set null,
  description text not null,
  qty numeric(14,3) not null check (qty > 0),
  unit_price_kurus bigint not null default 0 check (unit_price_kurus >= 0),
  -- satis anindaki ortalama maliyet (urun) veya iscilik maliyeti (hizmet)
  unit_cost_kurus numeric(16,4) not null default 0,
  total_kurus bigint not null default 0,
  job_item_id uuid references public.job_items(id) on delete set null,
  created_at timestamptz not null default now()
);
create index transaction_items_tx_idx on public.transaction_items(transaction_id);
create index transaction_items_product_idx on public.transaction_items(product_service_id);

-- =====================================================================
-- Sabit giderler ve aylik donem takibi
-- =====================================================================
create table public.expense_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  kind public.expense_category_kind not null default 'variable',
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);

create table public.fixed_expenses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  category text not null default 'Diger',
  amount_kurus bigint not null check (amount_kurus > 0),
  due_day smallint check (due_day is null or (due_day between 1 and 31)),
  notes text,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index fixed_expenses_tenant_idx on public.fixed_expenses(tenant_id) where is_active;

create table public.fixed_expense_periods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  fixed_expense_id uuid not null references public.fixed_expenses(id) on delete cascade,
  period_year smallint not null check (period_year between 2000 and 2100),
  period_month smallint not null check (period_month between 1 and 12),
  amount_kurus bigint not null check (amount_kurus >= 0),
  status public.period_status not null default 'draft',
  note text,
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (fixed_expense_id, period_year, period_month)
);
create index fixed_periods_tenant_idx on public.fixed_expense_periods(tenant_id, period_year, period_month);

-- =====================================================================
-- Hatirlaticilar, dosyalar
-- =====================================================================
create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  note text,
  remind_at timestamptz not null,
  related_type text,
  related_id uuid,
  is_done boolean not null default false,
  done_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index reminders_user_due_idx on public.reminders(user_id, remind_at) where is_done = false;

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  owner_type text not null,
  owner_id uuid not null,
  storage_path text not null,
  mime_type text,
  size_bytes bigint,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index attachments_owner_idx on public.attachments(owner_type, owner_id);

-- =====================================================================
-- Denetim izi (audit) ve AI kullanim/butce
-- =====================================================================
create table public.audit_logs (
  id bigint generated always as identity primary key,
  tenant_id uuid references public.tenants(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text,
  entity_id uuid,
  summary text,
  payload jsonb,
  device_id text,
  created_at timestamptz not null default now()
);
create index audit_logs_tenant_date_idx on public.audit_logs(tenant_id, created_at desc);
create index audit_logs_user_idx on public.audit_logs(tenant_id, user_id, created_at desc);

create table public.ai_usage (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  provider text not null,
  model text not null,
  task text,
  credential_source text not null default 'app' check (credential_source in ('app', 'byok')),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  remaining_quota jsonb,
  created_at timestamptz not null default now()
);
create index ai_usage_tenant_date_idx on public.ai_usage(tenant_id, created_at desc);

create table public.ai_budgets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  period text not null check (period in ('daily', 'monthly')),
  token_limit bigint not null check (token_limit > 0),
  is_active boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (tenant_id, period)
);

-- Sadece service role / Edge Function erisir (RLS politikasi yok)
create table public.ai_credentials (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  provider text not null,
  encrypted_api_key text not null,
  key_hint text,
  -- base_url, model, cheap_model gibi saglayiciya ozel ayarlar
  config jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, provider)
);

-- =====================================================================
-- Asistan sohbeti / proaktif mesajlar / tercihler
-- =====================================================================
create table public.assistant_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  direction text not null check (direction in ('assistant', 'user')),
  kind public.assistant_message_kind not null default 'chat',
  content text not null,
  payload jsonb,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index assistant_messages_user_idx on public.assistant_messages(user_id, created_at desc);

create table public.assistant_schedules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  morning_briefing_enabled boolean not null default true,
  morning_briefing_time time not null default '08:00',
  evening_summary_enabled boolean not null default true,
  evening_summary_time time not null default '19:00',
  quiet_start time not null default '22:00',
  quiet_end time not null default '07:00',
  payment_balance_alerts boolean not null default true,
  low_stock_alerts boolean not null default true,
  debt_due_alerts boolean not null default true,
  quota_alerts boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);

-- =====================================================================
-- Konum / ziyaret (is modu)
-- =====================================================================
create table public.visits (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  customer_supplier_id uuid references public.customers_suppliers(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  visited_at timestamptz not null default now(),
  latitude double precision,
  longitude double precision,
  note text,
  source public.visit_source not null default 'manual',
  created_at timestamptz not null default now()
);
create index visits_cari_idx on public.visits(customer_supplier_id, visited_at desc);
create index visits_tenant_idx on public.visits(tenant_id, visited_at desc);

-- =====================================================================
-- Entegrasyonlar (IMAP) ve dis mesajlar (mail / paylasilan WhatsApp metni)
-- =====================================================================
create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider public.integration_provider not null default 'imap',
  -- host, port, username, tls, folders, senders (jsonb)
  config jsonb not null default '{}'::jsonb,
  encrypted_secret text,
  is_active boolean not null default true,
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id, provider)
);

create table public.external_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  integration_id uuid references public.integrations(id) on delete set null,
  source public.external_message_source not null,
  external_id text,
  sender text,
  subject text,
  snippet text,
  summary text,
  received_at timestamptz not null default now(),
  matched_customer_supplier_id uuid references public.customers_suppliers(id) on delete set null,
  is_read boolean not null default false,
  payload jsonb,
  created_at timestamptz not null default now(),
  unique (tenant_id, source, external_id)
);
create index external_messages_user_idx on public.external_messages(user_id, received_at desc);

-- =====================================================================
-- updated_at tetikleyicileri
-- =====================================================================
do $$
declare
  t text;
begin
  foreach t in array array[
    'tenants', 'profiles', 'memberships', 'customers_suppliers', 'products_services',
    'jobs', 'fixed_expenses', 'fixed_expense_periods', 'reminders', 'ai_credentials',
    'assistant_schedules', 'integrations'
  ]
  loop
    execute format(
      'create trigger %I_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      t, t
    );
  end loop;
end;
$$;
