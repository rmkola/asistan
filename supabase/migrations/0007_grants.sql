-- =====================================================================
-- Asistan - 0007: Tablo/view yetkileri (RLS'in ustune erisim izinleri)
-- Bu projede public semada olusturulan tablolar icin authenticated rolu
-- otomatik tablo yetkisi almadigi icin acik GRANT'lere ihtiyac var.
-- Gercek erisim siniri RLS politikalaridir; burada yalnizca
-- tablo/kolon seviyesinde gerekli izinler verilir.
-- =====================================================================

grant usage on schema public to authenticated, anon;

-- ---------- Isletme / kullanici ----------
grant select, update on public.tenants to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.memberships to authenticated;

-- ---------- Cari / urun / stok ----------
grant select, insert, update, delete on public.customers_suppliers to authenticated;
grant select, insert, update, delete on public.products_services to authenticated;
grant select on public.stock_movements to authenticated;

-- ---------- Is / gorev ----------
grant select, insert, update, delete on public.jobs to authenticated;
grant select, insert, update, delete on public.job_items to authenticated;

-- ---------- Islemler (append-only; yazma security definer RPC'lerde) ----------
grant select on public.transactions to authenticated;
grant select on public.transaction_items to authenticated;

-- ---------- Giderler ----------
grant select, insert, update, delete on public.expense_categories to authenticated;
grant select, insert, update, delete on public.fixed_expenses to authenticated;
grant select, update on public.fixed_expense_periods to authenticated;

-- ---------- Diger ----------
grant select, insert, update, delete on public.reminders to authenticated;
grant select, insert, update, delete on public.attachments to authenticated;
grant select on public.audit_logs to authenticated;
grant select on public.ai_usage to authenticated;
grant select, insert, update, delete on public.ai_budgets to authenticated;
grant select, insert, update on public.assistant_messages to authenticated;
grant select, insert, update, delete on public.assistant_schedules to authenticated;
grant select, insert, update, delete on public.visits to authenticated;
grant select, insert, update, delete on public.external_messages to authenticated;

-- ---------- Hassas tablolar: istemciye kapali ----------
-- ai_credentials: yalnizca service role (Edge Function) erisir
revoke all on public.ai_credentials from anon, authenticated;

-- integrations: sifreli alan (encrypted_secret) istemciye kapali, kolon bazli izin
revoke all on public.integrations from anon, authenticated;
grant select (id, tenant_id, user_id, provider, config, is_active, last_sync_at, last_error, created_at, updated_at)
  on public.integrations to authenticated;
grant insert (tenant_id, user_id, provider, config, is_active) on public.integrations to authenticated;
grant update (config, is_active) on public.integrations to authenticated;
grant delete on public.integrations to authenticated;

-- ---------- View'lar ----------
grant select on public.customer_balances to authenticated;
grant select on public.low_stock_products to authenticated;
grant select on public.job_overview to authenticated;
grant select on public.user_daily_activity to authenticated;

-- ---------- Sequence'lar (identity kolonlu tablolar) ----------
grant usage, select on all sequences in schema public to authenticated;
