-- =====================================================================
-- Asistan - 0004: Row Level Security, yetkiler, tetikleyiciler
-- =====================================================================

-- ---------- RLS ac ----------
do $$
declare
  t text;
begin
  foreach t in array array[
    'tenants', 'profiles', 'memberships', 'customers_suppliers', 'products_services',
    'stock_movements', 'jobs', 'job_items', 'transactions', 'transaction_items',
    'expense_categories', 'fixed_expenses', 'fixed_expense_periods', 'reminders', 'attachments',
    'audit_logs', 'ai_usage', 'ai_budgets', 'ai_credentials', 'assistant_messages',
    'assistant_schedules', 'visits', 'integrations', 'external_messages'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end;
$$;

-- ---------- tenants ----------
create policy tenants_select_member on public.tenants
  for select to authenticated using (id = public.current_tenant_id());
create policy tenants_update_owner on public.tenants
  for update to authenticated using (id = public.current_tenant_id() and public.is_owner())
  with check (id = public.current_tenant_id() and public.is_owner());

-- ---------- profiles ----------
create policy profiles_select on public.profiles
  for select to authenticated using (
    id = auth.uid()
    or exists (
      select 1 from public.memberships m
      where m.user_id = profiles.id and m.tenant_id = public.current_tenant_id()
    )
  );
create policy profiles_insert_self on public.profiles
  for insert to authenticated with check (id = auth.uid());
create policy profiles_update_self on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- ---------- memberships ----------
create policy memberships_select on public.memberships
  for select to authenticated using (tenant_id = public.current_tenant_id());
create policy memberships_insert_owner on public.memberships
  for insert to authenticated with check (tenant_id = public.current_tenant_id() and public.is_owner());
create policy memberships_update_owner on public.memberships
  for update to authenticated using (tenant_id = public.current_tenant_id() and public.is_owner())
  with check (tenant_id = public.current_tenant_id() and public.is_owner());
create policy memberships_delete_owner on public.memberships
  for delete to authenticated using (tenant_id = public.current_tenant_id() and public.is_owner());

-- ---------- customers_suppliers ----------
create policy cari_select_member on public.customers_suppliers
  for select to authenticated using (tenant_id = public.current_tenant_id());
create policy cari_insert_write on public.customers_suppliers
  for insert to authenticated with check (tenant_id = public.current_tenant_id() and public.can_write());
create policy cari_update_write on public.customers_suppliers
  for update to authenticated using (tenant_id = public.current_tenant_id() and public.can_write())
  with check (tenant_id = public.current_tenant_id() and public.can_write());
create policy cari_delete_owner_manager on public.customers_suppliers
  for delete to authenticated using (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'manager')
  );

-- ---------- products_services (yazma: owner/manager) ----------
create policy products_select_member on public.products_services
  for select to authenticated using (tenant_id = public.current_tenant_id());
create policy products_insert_manage on public.products_services
  for insert to authenticated with check (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'manager')
  );
create policy products_update_manage on public.products_services
  for update to authenticated using (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'manager')
  ) with check (tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'manager'));
create policy products_delete_manage on public.products_services
  for delete to authenticated using (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'manager')
  );

-- ---------- stock_movements (sadece okuma; yazma RPC) ----------
create policy stock_select_member on public.stock_movements
  for select to authenticated using (tenant_id = public.current_tenant_id());

-- ---------- jobs ----------
create policy jobs_select on public.jobs
  for select to authenticated using (
    tenant_id = public.current_tenant_id()
    and (
      public.current_member_role() in ('owner', 'manager', 'accountant')
      or assigned_to = auth.uid()
      or created_by = auth.uid()
    )
  );
create policy jobs_insert on public.jobs
  for insert to authenticated with check (
    tenant_id = public.current_tenant_id()
    and public.can_write()
    and (
      public.current_member_role() in ('owner', 'manager')
      or created_by = auth.uid()
    )
  );
create policy jobs_update on public.jobs
  for update to authenticated using (
    tenant_id = public.current_tenant_id()
    and public.can_write()
    and (
      public.current_member_role() in ('owner', 'manager')
      or assigned_to = auth.uid()
      or created_by = auth.uid()
    )
  ) with check (
    tenant_id = public.current_tenant_id()
    and public.can_write()
    and (
      public.current_member_role() in ('owner', 'manager')
      or assigned_to = auth.uid()
      or created_by = auth.uid()
    )
  );
create policy jobs_delete on public.jobs
  for delete to authenticated using (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'manager')
  );

-- ---------- job_items ----------
create policy job_items_select on public.job_items
  for select to authenticated using (
    tenant_id = public.current_tenant_id()
    and exists (
      select 1 from public.jobs j
      where j.id = job_items.job_id
        and (
          public.current_member_role() in ('owner', 'manager', 'accountant')
          or j.assigned_to = auth.uid()
          or j.created_by = auth.uid()
        )
    )
  );
create policy job_items_insert on public.job_items
  for insert to authenticated with check (
    tenant_id = public.current_tenant_id()
    and public.can_write()
    and exists (
      select 1 from public.jobs j
      where j.id = job_items.job_id
        and (
          public.current_member_role() in ('owner', 'manager')
          or j.assigned_to = auth.uid()
          or j.created_by = auth.uid()
        )
    )
  );
create policy job_items_update on public.job_items
  for update to authenticated using (
    tenant_id = public.current_tenant_id()
    and public.can_write()
    and exists (
      select 1 from public.jobs j
      where j.id = job_items.job_id
        and (
          public.current_member_role() in ('owner', 'manager')
          or j.assigned_to = auth.uid()
          or j.created_by = auth.uid()
        )
    )
  ) with check (tenant_id = public.current_tenant_id());
create policy job_items_delete on public.job_items
  for delete to authenticated using (
    tenant_id = public.current_tenant_id()
    and public.can_write()
    and exists (
      select 1 from public.jobs j
      where j.id = job_items.job_id
        and (
          public.current_member_role() in ('owner', 'manager')
          or j.assigned_to = auth.uid()
          or j.created_by = auth.uid()
        )
    )
  );

-- ---------- transactions (append-only; yazma/iptal RPC) ----------
create policy transactions_select on public.transactions
  for select to authenticated using (
    tenant_id = public.current_tenant_id()
    and (
      public.current_member_role() in ('owner', 'manager', 'accountant')
      or created_by = auth.uid()
    )
  );

-- ---------- transaction_items (maliyet icerir; sadece yonetim/rapor rolleri) ----------
create policy transaction_items_select on public.transaction_items
  for select to authenticated using (
    tenant_id = public.current_tenant_id()
    and public.current_member_role() in ('owner', 'manager', 'accountant')
  );

-- ---------- expense_categories ----------
create policy expense_categories_select on public.expense_categories
  for select to authenticated using (
    tenant_id = public.current_tenant_id()
    and public.current_member_role() in ('owner', 'manager', 'accountant')
  );
create policy expense_categories_write on public.expense_categories
  for all to authenticated using (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'manager')
  ) with check (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'manager')
  );

-- ---------- fixed_expenses (SADECE owner yazar; owner/accountant okur; staff erisemez) ----------
create policy fixed_expenses_select on public.fixed_expenses
  for select to authenticated using (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'accountant')
  );
create policy fixed_expenses_write on public.fixed_expenses
  for all to authenticated using (
    tenant_id = public.current_tenant_id() and public.is_owner()
  ) with check (
    tenant_id = public.current_tenant_id() and public.is_owner()
  );

-- ---------- fixed_expense_periods ----------
create policy fixed_periods_select on public.fixed_expense_periods
  for select to authenticated using (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'accountant')
  );
create policy fixed_periods_update_owner on public.fixed_expense_periods
  for update to authenticated using (
    tenant_id = public.current_tenant_id() and public.is_owner()
  ) with check (
    tenant_id = public.current_tenant_id() and public.is_owner()
  );

-- ---------- reminders ----------
create policy reminders_select on public.reminders
  for select to authenticated using (user_id = auth.uid() and tenant_id = public.current_tenant_id());
create policy reminders_write on public.reminders
  for all to authenticated using (user_id = auth.uid() and tenant_id = public.current_tenant_id())
  with check (user_id = auth.uid() and tenant_id = public.current_tenant_id());

-- ---------- attachments ----------
create policy attachments_select on public.attachments
  for select to authenticated using (tenant_id = public.current_tenant_id());
create policy attachments_write on public.attachments
  for all to authenticated using (tenant_id = public.current_tenant_id() and public.can_write())
  with check (tenant_id = public.current_tenant_id() and public.can_write());

-- ---------- audit_logs (owner/accountant okur; yazma sadece security definer) ----------
create policy audit_logs_select on public.audit_logs
  for select to authenticated using (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'accountant')
  );

-- ---------- ai_usage / ai_budgets ----------
create policy ai_usage_select on public.ai_usage
  for select to authenticated using (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'accountant')
  );
create policy ai_budgets_select on public.ai_budgets
  for select to authenticated using (
    tenant_id = public.current_tenant_id() and public.current_member_role() in ('owner', 'accountant')
  );
create policy ai_budgets_write_owner on public.ai_budgets
  for all to authenticated using (
    tenant_id = public.current_tenant_id() and public.is_owner()
  ) with check (
    tenant_id = public.current_tenant_id() and public.is_owner()
  );

-- ai_credentials: RLS acik, politika yok -> sadece service role (Edge Function) erisir
revoke all on public.ai_credentials from anon, authenticated;

-- ---------- assistant_messages ----------
create policy assistant_messages_select on public.assistant_messages
  for select to authenticated using (user_id = auth.uid() and tenant_id = public.current_tenant_id());
create policy assistant_messages_insert_user on public.assistant_messages
  for insert to authenticated with check (
    user_id = auth.uid() and tenant_id = public.current_tenant_id()
    and direction = 'user'
  );
create policy assistant_messages_update_own on public.assistant_messages
  for update to authenticated using (user_id = auth.uid() and tenant_id = public.current_tenant_id())
  with check (user_id = auth.uid() and tenant_id = public.current_tenant_id());

-- ---------- assistant_schedules ----------
create policy assistant_schedules_all_own on public.assistant_schedules
  for all to authenticated using (user_id = auth.uid() and tenant_id = public.current_tenant_id())
  with check (user_id = auth.uid() and tenant_id = public.current_tenant_id());

-- ---------- visits ----------
create policy visits_select on public.visits
  for select to authenticated using (
    tenant_id = public.current_tenant_id()
    and (
      public.current_member_role() in ('owner', 'manager', 'accountant')
      or user_id = auth.uid()
    )
  );
create policy visits_insert on public.visits
  for insert to authenticated with check (
    tenant_id = public.current_tenant_id()
    and public.can_write()
    and (user_id = auth.uid() or public.current_member_role() in ('owner', 'manager'))
  );
create policy visits_update on public.visits
  for update to authenticated using (
    tenant_id = public.current_tenant_id()
    and (public.current_member_role() in ('owner', 'manager') or user_id = auth.uid())
  ) with check (tenant_id = public.current_tenant_id());
create policy visits_delete on public.visits
  for delete to authenticated using (
    tenant_id = public.current_tenant_id()
    and (public.current_member_role() in ('owner', 'manager') or user_id = auth.uid())
  );

-- ---------- integrations (kullanici kendi entegrasyonu; sifreli alan istemciye kapali) ----------
create policy integrations_all_own on public.integrations
  for all to authenticated using (user_id = auth.uid() and tenant_id = public.current_tenant_id())
  with check (user_id = auth.uid() and tenant_id = public.current_tenant_id());

revoke all on public.integrations from anon, authenticated;
grant select (id, tenant_id, user_id, provider, config, is_active, last_sync_at, last_error, created_at, updated_at)
  on public.integrations to authenticated;
grant insert (tenant_id, user_id, provider, config, is_active) on public.integrations to authenticated;
grant update (config, is_active) on public.integrations to authenticated;
grant delete on public.integrations to authenticated;

-- ---------- external_messages ----------
create policy external_messages_select on public.external_messages
  for select to authenticated using (user_id = auth.uid() and tenant_id = public.current_tenant_id());
create policy external_messages_insert_share on public.external_messages
  for insert to authenticated with check (
    user_id = auth.uid() and tenant_id = public.current_tenant_id()
    and source in ('share', 'whatsapp_share')
  );
create policy external_messages_update_own on public.external_messages
  for update to authenticated using (user_id = auth.uid() and tenant_id = public.current_tenant_id())
  with check (user_id = auth.uid() and tenant_id = public.current_tenant_id());
create policy external_messages_delete_own on public.external_messages
  for delete to authenticated using (user_id = auth.uid() and tenant_id = public.current_tenant_id());

-- =====================================================================
-- Fonksiyon yetkileri (sadece giris yapmis kullanicilar cagirabilir)
-- =====================================================================
revoke execute on function public.create_tenant(text, text) from public, anon;
revoke execute on function public.create_sale(uuid, jsonb, uuid, public.payment_method, text, timestamptz, uuid, text) from public, anon;
revoke execute on function public.create_purchase(uuid, jsonb, uuid, public.payment_method, text, timestamptz, text) from public, anon;
revoke execute on function public.record_collection(uuid, uuid, bigint, public.payment_method, text, timestamptz, uuid, text) from public, anon;
revoke execute on function public.record_payment(uuid, uuid, bigint, public.payment_method, text, timestamptz, text) from public, anon;
revoke execute on function public.record_expense(uuid, bigint, text, public.payment_method, timestamptz, boolean, text) from public, anon;
revoke execute on function public.adjust_stock(uuid, uuid, numeric, text) from public, anon;
revoke execute on function public.cancel_transaction(uuid) from public, anon;
revoke execute on function public.ensure_fixed_expense_periods(uuid, smallint, smallint) from public, anon;
revoke execute on function public.update_fixed_expense_period(uuid, bigint, text) from public, anon;
revoke execute on function public.confirm_fixed_expense_periods(uuid, smallint, smallint, uuid) from public, anon;
revoke execute on function public.profit_loss(uuid, date, date) from public, anon;
revoke execute on function public.payment_balance(uuid, date, date) from public, anon;
revoke execute on function public.nearby_customers(uuid, double precision, double precision, double precision) from public, anon;
revoke execute on function public.get_customer_balance(uuid) from public, anon;
revoke execute on function public.write_audit(uuid, text, text, uuid, text, jsonb) from public, anon;

grant execute on function public.create_tenant(text, text) to authenticated;
grant execute on function public.create_sale(uuid, jsonb, uuid, public.payment_method, text, timestamptz, uuid, text) to authenticated;
grant execute on function public.create_purchase(uuid, jsonb, uuid, public.payment_method, text, timestamptz, text) to authenticated;
grant execute on function public.record_collection(uuid, uuid, bigint, public.payment_method, text, timestamptz, uuid, text) to authenticated;
grant execute on function public.record_payment(uuid, uuid, bigint, public.payment_method, text, timestamptz, text) to authenticated;
grant execute on function public.record_expense(uuid, bigint, text, public.payment_method, timestamptz, boolean, text) to authenticated;
grant execute on function public.adjust_stock(uuid, uuid, numeric, text) to authenticated;
grant execute on function public.cancel_transaction(uuid) to authenticated;
grant execute on function public.ensure_fixed_expense_periods(uuid, smallint, smallint) to authenticated;
grant execute on function public.update_fixed_expense_period(uuid, bigint, text) to authenticated;
grant execute on function public.confirm_fixed_expense_periods(uuid, smallint, smallint, uuid) to authenticated;
grant execute on function public.profit_loss(uuid, date, date) to authenticated;
grant execute on function public.payment_balance(uuid, date, date) to authenticated;
grant execute on function public.nearby_customers(uuid, double precision, double precision, double precision) to authenticated;
grant execute on function public.get_customer_balance(uuid) to authenticated;

-- =====================================================================
-- Yeni kullanici -> profiles otomatik kayit
-- =====================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles(id, full_name, phone)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''), new.phone)
  on conflict (id) do update set phone = coalesce(excluded.phone, public.profiles.phone);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- =====================================================================
-- Degisiklik denetim tetikleyicileri (kritik tablolar)
-- =====================================================================
create or replace function public.audit_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid;
  v_entity uuid;
  v_payload jsonb;
begin
  if tg_op = 'DELETE' then
    v_tenant := old.tenant_id;
    v_entity := old.id;
    v_payload := to_jsonb(old);
  else
    v_tenant := new.tenant_id;
    v_entity := new.id;
    v_payload := to_jsonb(new);
  end if;

  -- Isletme siliniyorsa (cascade) veya artik yoksa denetim kaydi yazilmaz;
  -- aksi halde audit_logs'un tenant_id foreign key'i silme islemini engeller.
  if not exists (select 1 from public.tenants t where t.id = v_tenant) then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  insert into public.audit_logs(tenant_id, user_id, action, entity_type, entity_id, summary, payload)
  values (v_tenant, auth.uid(), lower(tg_table_name) || '.' || lower(tg_op), tg_table_name, v_entity,
          tg_table_name || ' ' || lower(tg_op), v_payload);

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists audit_memberships on public.memberships;
create trigger audit_memberships after insert or update or delete on public.memberships
  for each row execute function public.audit_changes();

drop trigger if exists audit_cari on public.customers_suppliers;
create trigger audit_cari after insert or update or delete on public.customers_suppliers
  for each row execute function public.audit_changes();

drop trigger if exists audit_jobs on public.jobs;
create trigger audit_jobs after insert or update or delete on public.jobs
  for each row execute function public.audit_changes();

drop trigger if exists audit_fixed_periods on public.fixed_expense_periods;
create trigger audit_fixed_periods after insert or update or delete on public.fixed_expense_periods
  for each row execute function public.audit_changes();
