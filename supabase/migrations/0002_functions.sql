-- =====================================================================
-- Asistan - 0002: Yardimci fonksiyonlar, RPC'ler, view'lar, tetikleyiciler
-- Tum yazma islemleri onayli RPC'ler uzerinden yapilir; bu fonksiyonlar
-- security definer'dir ve kendi yetki kontrollerini yapar.
-- =====================================================================

-- Cari bakiye gorunumu (SQL fonksiyonlari asagida kullandigi icin once tanimlanir).
-- Pozitif = musteri bize borclu, negatif = biz tedarikciye borcluyuz.
-- RLS cagiran kullanicinin transactions politikalarina gore uygulanir.
create or replace view public.customer_balances
with (security_invoker = true) as
select
  t.tenant_id,
  t.customer_supplier_id,
  sum(
    (case when t.is_reversal then -1 else 1 end) *
    (case
       when t.type = 'sale' and t.method = 'credit' then t.amount_kurus
       when t.type = 'purchase' and t.method = 'credit' then -t.amount_kurus
       when t.type = 'collection' then -t.amount_kurus
       when t.type = 'payment' then t.amount_kurus
       else 0
     end)
  )::bigint as balance_kurus
from public.transactions t
where t.customer_supplier_id is not null
  and t.is_cancelled = false
group by t.tenant_id, t.customer_supplier_id;

-- ---------- oturum yardimcilari ----------
create or replace function public.current_tenant_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select tenant_id
  from public.memberships
  where user_id = auth.uid() and is_active = true
  order by created_at
  limit 1;
$$;

create or replace function public.current_member_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role::text
  from public.memberships
  where user_id = auth.uid() and is_active = true
  order by created_at
  limit 1;
$$;

create or replace function public.is_owner()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce(public.current_member_role() = 'owner', false); $$;

create or replace function public.can_write()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce(public.current_member_role() in ('owner', 'manager', 'staff'), false); $$;

create or replace function public.can_view_reports()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce(public.current_member_role() in ('owner', 'manager', 'accountant'), false); $$;

-- Yetki kontrolu: uye mi + rol listesinde mi
create or replace function public.authorize(p_tenant uuid, p_roles text[] default null)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  select m.role::text into v_role
  from public.memberships m
  where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.is_active = true;
  if v_role is null then
    raise exception 'Bu isletmeye erisim yetkiniz yok' using errcode = '42501';
  end if;
  if p_roles is not null and not (v_role = any(p_roles)) then
    raise exception 'Bu islem icin yetkiniz yok' using errcode = '42501';
  end if;
  return v_role;
end;
$$;

-- Alt kullanici islem tutari limiti
create or replace function public.check_staff_limit(p_tenant uuid, p_amount_kurus bigint)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_m public.memberships%rowtype;
begin
  select * into v_m from public.memberships
  where tenant_id = p_tenant and user_id = auth.uid() and is_active = true;
  if v_m.role = 'manager' then
    return;
  end if;
  if v_m.role = 'staff' and v_m.max_transaction_kurus is not null and p_amount_kurus > v_m.max_transaction_kurus then
    raise exception 'Islem tutari yetkinizin ustunde (limit: % TL)', round(v_m.max_transaction_kurus / 100.0, 2)
      using errcode = '42501';
  end if;
end;
$$;

create or replace function public.write_audit(
  p_tenant uuid, p_action text, p_entity_type text, p_entity_id uuid, p_summary text, p_payload jsonb default null
) returns void
language sql security definer set search_path = public
as $$
  insert into public.audit_logs(tenant_id, user_id, action, entity_type, entity_id, summary, payload)
  values (p_tenant, auth.uid(), p_action, p_entity_type, p_entity_id, p_summary, p_payload);
$$;

-- =====================================================================
-- Isletme olusturma (kayit akisi)
-- =====================================================================
create or replace function public.create_tenant(p_name text, p_full_name text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid;
  v_existing uuid;
begin
  if auth.uid() is null then
    raise exception 'Oturum gerekli' using errcode = '42501';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Isletme adi gerekli';
  end if;

  select tenant_id into v_existing from public.memberships
  where user_id = auth.uid() and is_active = true
  limit 1;
  if v_existing is not null then
    return v_existing;
  end if;

  insert into public.profiles(id, full_name)
  values (auth.uid(), p_full_name)
  on conflict (id) do update set full_name = coalesce(excluded.full_name, public.profiles.full_name);

  insert into public.tenants(name, owner_user_id)
  values (trim(p_name), auth.uid())
  returning id into v_tenant;

  insert into public.memberships(tenant_id, user_id, role)
  values (v_tenant, auth.uid(), 'owner');

  insert into public.assistant_schedules(tenant_id, user_id)
  values (v_tenant, auth.uid())
  on conflict do nothing;

  perform public.write_audit(v_tenant, 'tenant.create', 'tenants', v_tenant, 'Isletme olusturuldu', null);
  return v_tenant;
end;
$$;

-- =====================================================================
-- SATIS (urun stoktan duser, ortalama maliyetten COGS; hizmet iscilik maliyeti)
-- p_items: [{"kind":"product|service","product_service_id":"uuid|null",
--            "description":"...","qty":1,"unit_price_kurus":50000}]
-- =====================================================================
create or replace function public.create_sale(
  p_tenant_id uuid,
  p_items jsonb,
  p_customer_id uuid default null,
  p_method public.payment_method default 'cash',
  p_description text default null,
  p_occurred_at timestamptz default now(),
  p_job_id uuid default null,
  p_source text default 'manual'
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx uuid;
  v_total bigint := 0;
  v_item jsonb;
  v_pid uuid;
  v_qty numeric(14,3);
  v_price bigint;
  v_line bigint;
  v_kind public.item_kind;
  v_desc text;
  v_prod public.products_services%rowtype;
  v_cost numeric(16,4);
  v_line_cost bigint;
begin
  perform public.authorize(p_tenant_id, array['owner', 'manager', 'staff']);

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Satis icin en az bir kalem gerekli';
  end if;
  if p_method = 'credit' and p_customer_id is null then
    raise exception 'Veresiye satis icin musteri secilmelidir';
  end if;
  if p_customer_id is not null and not exists (
    select 1 from public.customers_suppliers c where c.id = p_customer_id and c.tenant_id = p_tenant_id
  ) then
    raise exception 'Musteri bulunamadi';
  end if;
  if p_job_id is not null and not exists (
    select 1 from public.jobs j where j.id = p_job_id and j.tenant_id = p_tenant_id
  ) then
    raise exception 'Is kaydi bulunamadi';
  end if;

  -- 1) toplam tutar
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_pid := nullif(v_item->>'product_service_id', '')::uuid;
    v_qty := coalesce((v_item->>'qty')::numeric, 1);
    if v_qty <= 0 then raise exception 'Miktar sifirdan buyuk olmali'; end if;
    if v_pid is not null then
      select * into v_prod from public.products_services where id = v_pid and tenant_id = p_tenant_id;
      if not found then raise exception 'Urun/hizmet bulunamadi: %', v_pid; end if;
      v_price := coalesce(nullif(v_item->>'unit_price_kurus', '')::bigint, v_prod.sale_price_kurus);
    else
      v_price := coalesce(nullif(v_item->>'unit_price_kurus', '')::bigint, 0);
    end if;
    v_line := round(v_qty * v_price)::bigint;
    v_total := v_total + v_line;
  end loop;

  if v_total <= 0 then
    raise exception 'Satis tutari sifirdan buyuk olmali';
  end if;
  perform public.check_staff_limit(p_tenant_id, v_total);

  -- 2) islem kaydi
  insert into public.transactions(tenant_id, type, customer_supplier_id, job_id, method, amount_kurus, description, occurred_at, source, created_by)
  values (p_tenant_id, 'sale', p_customer_id, p_job_id, p_method, v_total,
          coalesce(p_description, 'Satis'), coalesce(p_occurred_at, now()), coalesce(p_source, 'manual'), auth.uid())
  returning id into v_tx;

  -- 3) kalemler, stok dusumu ve maliyet
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_pid := nullif(v_item->>'product_service_id', '')::uuid;
    v_qty := coalesce((v_item->>'qty')::numeric, 1);
    v_kind := coalesce(nullif(v_item->>'kind', '')::public.item_kind, 'product');
    v_desc := nullif(v_item->>'description', '');
    v_cost := 0;

    if v_pid is not null then
      select * into v_prod from public.products_services
      where id = v_pid and tenant_id = p_tenant_id
      for update;
      if not found then raise exception 'Urun/hizmet bulunamadi: %', v_pid; end if;
      v_kind := v_prod.kind;
      v_desc := coalesce(v_desc, v_prod.name);
      v_price := coalesce(nullif(v_item->>'unit_price_kurus', '')::bigint, v_prod.sale_price_kurus);

      if v_kind = 'product' then
        v_cost := v_prod.avg_cost_kurus;
        if v_prod.track_stock then
          update public.products_services
             set stock_qty = stock_qty - v_qty
           where id = v_pid;
          insert into public.stock_movements(tenant_id, product_id, movement_type, qty, unit_cost_kurus, total_cost_kurus, ref_type, ref_id, note, created_by)
          values (p_tenant_id, v_pid, 'out', -v_qty, v_cost, round(v_qty * v_cost)::bigint, 'transaction', v_tx,
                  coalesce(v_desc, 'Satis'), auth.uid());
        end if;
      else
        v_cost := v_prod.cost_price_kurus;
      end if;
    else
      if v_desc is null then raise exception 'Serbest kalem icin aciklama gerekli'; end if;
      v_price := coalesce(nullif(v_item->>'unit_price_kurus', '')::bigint, 0);
    end if;

    v_line := round(v_qty * v_price)::bigint;
    insert into public.transaction_items(tenant_id, transaction_id, kind, product_service_id, description, qty, unit_price_kurus, unit_cost_kurus, total_kurus)
    values (p_tenant_id, v_tx, v_kind, v_pid, v_desc, v_qty, v_price, v_cost, v_line);
  end loop;

  perform public.write_audit(p_tenant_id, 'transaction.sale', 'transactions', v_tx,
    format('Satis: %s TL (%s)', round(v_total / 100.0, 2), p_method),
    jsonb_build_object('customer_id', p_customer_id, 'job_id', p_job_id, 'method', p_method, 'source', p_source));

  return v_tx;
end;
$$;

-- =====================================================================
-- ALIS / STOK GIRISI (agirlikli ortalama maliyet guncellenir)
-- p_items: [{"product_service_id":"uuid","qty":10,"unit_cost_kurus":25000,"description":"..."}]
-- =====================================================================
create or replace function public.create_purchase(
  p_tenant_id uuid,
  p_items jsonb,
  p_supplier_id uuid default null,
  p_method public.payment_method default 'cash',
  p_description text default null,
  p_occurred_at timestamptz default now(),
  p_source text default 'manual'
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx uuid;
  v_total bigint := 0;
  v_item jsonb;
  v_pid uuid;
  v_qty numeric(14,3);
  v_unit_cost numeric(16,4);
  v_line bigint;
  v_prod public.products_services%rowtype;
  v_new_avg numeric(16,4);
begin
  perform public.authorize(p_tenant_id, array['owner', 'manager', 'staff']);

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Alis icin en az bir kalem gerekli';
  end if;
  if p_supplier_id is not null and not exists (
    select 1 from public.customers_suppliers c where c.id = p_supplier_id and c.tenant_id = p_tenant_id
  ) then
    raise exception 'Tedarikci bulunamadi';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_pid := nullif(v_item->>'product_service_id', '')::uuid;
    if v_pid is null then raise exception 'Alis kaleminde urun secilmelidir'; end if;
    select * into v_prod from public.products_services where id = v_pid and tenant_id = p_tenant_id;
    if not found then raise exception 'Urun bulunamadi: %', v_pid; end if;
    if v_prod.kind <> 'product' then raise exception 'Sadece urunler stoga alinabilir'; end if;
    v_qty := coalesce((v_item->>'qty')::numeric, 0);
    if v_qty <= 0 then raise exception 'Miktar sifirdan buyuk olmali'; end if;
    v_unit_cost := coalesce(nullif(v_item->>'unit_cost_kurus', '')::numeric, v_prod.cost_price_kurus);
    if v_unit_cost < 0 then raise exception 'Birim maliyet negatif olamaz'; end if;
    v_total := v_total + round(v_qty * v_unit_cost)::bigint;
  end loop;

  if v_total <= 0 then
    raise exception 'Alis tutari sifirdan buyuk olmali';
  end if;
  perform public.check_staff_limit(p_tenant_id, v_total);

  insert into public.transactions(tenant_id, type, customer_supplier_id, method, amount_kurus, description, occurred_at, source, created_by)
  values (p_tenant_id, 'purchase', p_supplier_id, p_method, v_total,
          coalesce(p_description, 'Alis'), coalesce(p_occurred_at, now()), coalesce(p_source, 'manual'), auth.uid())
  returning id into v_tx;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_pid := (v_item->>'product_service_id')::uuid;
    v_qty := coalesce((v_item->>'qty')::numeric, 0);
    select * into v_prod from public.products_services
    where id = v_pid and tenant_id = p_tenant_id
    for update;
    v_unit_cost := coalesce(nullif(v_item->>'unit_cost_kurus', '')::numeric, v_prod.cost_price_kurus);

    -- agirlikli ortalama maliyet
    if v_prod.stock_qty > 0 then
      v_new_avg := (v_prod.stock_qty * v_prod.avg_cost_kurus + v_qty * v_unit_cost) / (v_prod.stock_qty + v_qty);
    else
      v_new_avg := v_unit_cost;
    end if;

    update public.products_services
       set stock_qty = stock_qty + v_qty,
           avg_cost_kurus = round(v_new_avg, 4),
           cost_price_kurus = v_unit_cost
     where id = v_pid;

    insert into public.stock_movements(tenant_id, product_id, movement_type, qty, unit_cost_kurus, total_cost_kurus, ref_type, ref_id, note, created_by)
    values (p_tenant_id, v_pid, 'in', v_qty, v_unit_cost, round(v_qty * v_unit_cost)::bigint, 'transaction', v_tx,
            coalesce(nullif(v_item->>'description', ''), v_prod.name), auth.uid());

    insert into public.transaction_items(tenant_id, transaction_id, kind, product_service_id, description, qty, unit_price_kurus, unit_cost_kurus, total_kurus)
    values (p_tenant_id, v_tx, 'product', v_pid, coalesce(nullif(v_item->>'description', ''), v_prod.name), v_qty,
            round(v_unit_cost)::bigint, v_unit_cost, round(v_qty * v_unit_cost)::bigint);
  end loop;

  perform public.write_audit(p_tenant_id, 'transaction.purchase', 'transactions', v_tx,
    format('Alis: %s TL (%s)', round(v_total / 100.0, 2), p_method),
    jsonb_build_object('supplier_id', p_supplier_id, 'method', p_method));
  return v_tx;
end;
$$;

-- =====================================================================
-- TAHSILAT (musteriden para alma)
-- =====================================================================
create or replace function public.record_collection(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_amount_kurus bigint,
  p_method public.payment_method default 'cash',
  p_description text default null,
  p_occurred_at timestamptz default now(),
  p_job_id uuid default null,
  p_source text default 'manual'
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx uuid;
begin
  perform public.authorize(p_tenant_id, array['owner', 'manager', 'staff']);
  if p_amount_kurus is null or p_amount_kurus <= 0 then raise exception 'Tutar sifirdan buyuk olmali'; end if;
  if p_method = 'credit' then raise exception 'Tahsilatta veresiye yontemi kullanilamaz'; end if;
  if not exists (select 1 from public.customers_suppliers c where c.id = p_customer_id and c.tenant_id = p_tenant_id) then
    raise exception 'Musteri bulunamadi';
  end if;
  perform public.check_staff_limit(p_tenant_id, p_amount_kurus);

  insert into public.transactions(tenant_id, type, customer_supplier_id, job_id, method, amount_kurus, description, occurred_at, source, created_by)
  values (p_tenant_id, 'collection', p_customer_id, p_job_id, p_method, p_amount_kurus,
          coalesce(p_description, 'Tahsilat'), coalesce(p_occurred_at, now()), coalesce(p_source, 'manual'), auth.uid())
  returning id into v_tx;

  perform public.write_audit(p_tenant_id, 'transaction.collection', 'transactions', v_tx,
    format('Tahsilat: %s TL (%s)', round(p_amount_kurus / 100.0, 2), p_method),
    jsonb_build_object('customer_id', p_customer_id, 'job_id', p_job_id));
  return v_tx;
end;
$$;

-- =====================================================================
-- TEDARIKE ODEME
-- =====================================================================
create or replace function public.record_payment(
  p_tenant_id uuid,
  p_supplier_id uuid,
  p_amount_kurus bigint,
  p_method public.payment_method default 'cash',
  p_description text default null,
  p_occurred_at timestamptz default now(),
  p_source text default 'manual'
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx uuid;
begin
  perform public.authorize(p_tenant_id, array['owner', 'manager', 'staff']);
  if p_amount_kurus is null or p_amount_kurus <= 0 then raise exception 'Tutar sifirdan buyuk olmali'; end if;
  if p_method = 'credit' then raise exception 'Odemede veresiye yontemi kullanilamaz'; end if;
  if not exists (select 1 from public.customers_suppliers c where c.id = p_supplier_id and c.tenant_id = p_tenant_id) then
    raise exception 'Tedarikci bulunamadi';
  end if;
  perform public.check_staff_limit(p_tenant_id, p_amount_kurus);

  insert into public.transactions(tenant_id, type, customer_supplier_id, method, amount_kurus, description, occurred_at, source, created_by)
  values (p_tenant_id, 'payment', p_supplier_id, p_method, p_amount_kurus,
          coalesce(p_description, 'Tedarikci odemesi'), coalesce(p_occurred_at, now()), coalesce(p_source, 'manual'), auth.uid())
  returning id into v_tx;

  perform public.write_audit(p_tenant_id, 'transaction.payment', 'transactions', v_tx,
    format('Odeme: %s TL (%s)', round(p_amount_kurus / 100.0, 2), p_method),
    jsonb_build_object('supplier_id', p_supplier_id));
  return v_tx;
end;
$$;

-- =====================================================================
-- GIDER (degisken gider; sabit gider odemesi isaretlenebilir -> P&L'de cift sayilmaz)
-- =====================================================================
create or replace function public.record_expense(
  p_tenant_id uuid,
  p_amount_kurus bigint,
  p_description text,
  p_method public.payment_method default 'cash',
  p_occurred_at timestamptz default now(),
  p_is_fixed_expense_payment boolean default false,
  p_source text default 'manual'
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx uuid;
begin
  perform public.authorize(p_tenant_id, array['owner', 'manager', 'staff']);
  if p_amount_kurus is null or p_amount_kurus <= 0 then raise exception 'Tutar sifirdan buyuk olmali'; end if;
  if p_method = 'credit' then raise exception 'Giderde veresiye yontemi kullanilamaz'; end if;
  if p_description is null or length(trim(p_description)) = 0 then raise exception 'Gider aciklamasi gerekli'; end if;
  perform public.check_staff_limit(p_tenant_id, p_amount_kurus);

  insert into public.transactions(tenant_id, type, method, amount_kurus, description, occurred_at, is_fixed_expense_payment, source, created_by)
  values (p_tenant_id, 'expense', p_method, p_amount_kurus, trim(p_description), coalesce(p_occurred_at, now()),
          coalesce(p_is_fixed_expense_payment, false), coalesce(p_source, 'manual'), auth.uid())
  returning id into v_tx;

  perform public.write_audit(p_tenant_id, 'transaction.expense', 'transactions', v_tx,
    format('Gider: %s TL - %s', round(p_amount_kurus / 100.0, 2), trim(p_description)), null);
  return v_tx;
end;
$$;

-- =====================================================================
-- STOK SAYIM / DUZELTME (ortalama maliyet degismez)
-- =====================================================================
create or replace function public.adjust_stock(
  p_tenant_id uuid,
  p_product_id uuid,
  p_new_qty numeric,
  p_note text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prod public.products_services%rowtype;
  v_diff numeric(14,3);
begin
  perform public.authorize(p_tenant_id, array['owner', 'manager']);

  select * into v_prod from public.products_services
  where id = p_product_id and tenant_id = p_tenant_id
  for update;
  if not found then raise exception 'Urun bulunamadi'; end if;
  if not v_prod.track_stock then raise exception 'Bu kalemde stok takibi kapali'; end if;

  v_diff := p_new_qty - v_prod.stock_qty;
  if v_diff = 0 then return; end if;

  update public.products_services set stock_qty = p_new_qty where id = p_product_id;

  insert into public.stock_movements(tenant_id, product_id, movement_type, qty, unit_cost_kurus, total_cost_kurus, note, created_by)
  values (p_tenant_id, p_product_id, 'adjustment', v_diff, v_prod.avg_cost_kurus,
          round(abs(v_diff) * v_prod.avg_cost_kurus)::bigint, coalesce(p_note, 'Stok duzeltme'), auth.uid());

  perform public.write_audit(p_tenant_id, 'stock.adjust', 'products_services', p_product_id,
    format('Stok duzeltme: %s -> %s', v_prod.stock_qty, p_new_qty), null);
end;
$$;

-- =====================================================================
-- IPTAL / GERI ALMA (ters kayit; satista stok geri eklenir)
-- =====================================================================
create or replace function public.cancel_transaction(p_transaction_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx public.transactions%rowtype;
  v_rev uuid;
  v_m public.memberships%rowtype;
  v_item public.transaction_items%rowtype;
  v_prod public.products_services%rowtype;
begin
  select t.* into v_tx from public.transactions t where t.id = p_transaction_id;
  if not found then raise exception 'Islem bulunamadi'; end if;

  perform public.authorize(v_tx.tenant_id, array['owner', 'manager', 'staff']);

  select * into v_m from public.memberships
  where tenant_id = v_tx.tenant_id and user_id = auth.uid() and is_active = true;

  if v_tx.is_cancelled then raise exception 'Islem zaten iptal edilmis'; end if;
  if v_tx.is_reversal then raise exception 'Ters kayit iptal edilemez'; end if;

  if v_m.role in ('staff') then
    if v_tx.created_by is distinct from auth.uid() or not v_m.can_cancel_own then
      raise exception 'Sadece kendi isleminizi iptal edebilirsiniz' using errcode = '42501';
    end if;
  end if;

  -- ters kayit
  insert into public.transactions(
    tenant_id, type, customer_supplier_id, job_id, method, amount_kurus, description, occurred_at,
    is_fixed_expense_payment, is_reversal, reverses_id, source, created_by
  ) values (
    v_tx.tenant_id, v_tx.type, v_tx.customer_supplier_id, v_tx.job_id, v_tx.method, v_tx.amount_kurus,
    'IPTAL: ' || coalesce(v_tx.description, ''), now(), v_tx.is_fixed_expense_payment, true, v_tx.id,
    'cancel', auth.uid()
  ) returning id into v_rev;

  -- kalemleri kopyala + stok etkisini geri al
  for v_item in select * from public.transaction_items where transaction_id = v_tx.id loop
    insert into public.transaction_items(tenant_id, transaction_id, kind, product_service_id, description, qty, unit_price_kurus, unit_cost_kurus, total_kurus, job_item_id)
    values (v_item.tenant_id, v_rev, v_item.kind, v_item.product_service_id, v_item.description, v_item.qty,
            v_item.unit_price_kurus, v_item.unit_cost_kurus, v_item.total_kurus, v_item.job_item_id);

    if v_item.product_service_id is not null and v_tx.type in ('sale', 'purchase') then
      select * into v_prod from public.products_services
      where id = v_item.product_service_id and tenant_id = v_tx.tenant_id
      for update;
      if found and v_prod.track_stock then
        if v_tx.type = 'sale' then
          update public.products_services set stock_qty = stock_qty + v_item.qty where id = v_prod.id;
          insert into public.stock_movements(tenant_id, product_id, movement_type, qty, unit_cost_kurus, total_cost_kurus, ref_type, ref_id, note, created_by)
          values (v_tx.tenant_id, v_prod.id, 'in', v_item.qty, v_item.unit_cost_kurus, round(v_item.qty * v_item.unit_cost_kurus)::bigint,
                  'transaction', v_rev, 'Satis iptali - stok iadesi', auth.uid());
        else
          -- alis iptali: stok azalir, ortalama maliyet korunur (basitlestirilmis)
          update public.products_services set stock_qty = stock_qty - v_item.qty where id = v_prod.id;
          insert into public.stock_movements(tenant_id, product_id, movement_type, qty, unit_cost_kurus, total_cost_kurus, ref_type, ref_id, note, created_by)
          values (v_tx.tenant_id, v_prod.id, 'out', -v_item.qty, v_item.unit_cost_kurus, round(v_item.qty * v_item.unit_cost_kurus)::bigint,
                  'transaction', v_rev, 'Alis iptali', auth.uid());
        end if;
      end if;
    end if;
  end loop;

  update public.transactions
     set is_cancelled = true, cancelled_by = auth.uid(), cancelled_at = now()
   where id = v_tx.id;

  perform public.write_audit(v_tx.tenant_id, 'transaction.cancel', 'transactions', v_tx.id,
    format('Iptal: %s %s TL', v_tx.type, round(v_tx.amount_kurus / 100.0, 2)),
    jsonb_build_object('reversal_id', v_rev));

  return v_rev;
end;
$$;

-- =====================================================================
-- SABIT GIDER DONEMLERI
-- =====================================================================
-- Ay icin eksik donem satirlarini olusturur (onceki onayli tutar, yoksa tanimli tutar; taslak)
create or replace function public.ensure_fixed_expense_periods(
  p_tenant_id uuid, p_year smallint, p_month smallint
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fe public.fixed_expenses%rowtype;
  v_prev bigint;
  v_count integer := 0;
begin
  perform public.authorize(p_tenant_id, array['owner']);
  if p_month < 1 or p_month > 12 then raise exception 'Gecersiz ay'; end if;

  for v_fe in select * from public.fixed_expenses
    where tenant_id = p_tenant_id and is_active = true
  loop
    if not exists (
      select 1 from public.fixed_expense_periods
      where fixed_expense_id = v_fe.id and period_year = p_year and period_month = p_month
    ) then
      select amount_kurus into v_prev
      from public.fixed_expense_periods
      where fixed_expense_id = v_fe.id and status = 'confirmed'
        and (period_year, period_month) < (p_year, p_month)
      order by period_year desc, period_month desc
      limit 1;

      insert into public.fixed_expense_periods(tenant_id, fixed_expense_id, period_year, period_month, amount_kurus, status, note)
      values (p_tenant_id, v_fe.id, p_year, p_month, coalesce(v_prev, v_fe.amount_kurus), 'draft', 'Otomatik olusturuldu');
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

-- Donem tutarini guncelle (onayliysa taslaga duser, yeniden onay gerekir)
create or replace function public.update_fixed_expense_period(
  p_period_id uuid, p_amount_kurus bigint, p_note text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fp public.fixed_expense_periods%rowtype;
begin
  select * into v_fp from public.fixed_expense_periods where id = p_period_id;
  if not found then raise exception 'Donem bulunamadi'; end if;
  perform public.authorize(v_fp.tenant_id, array['owner']);
  if p_amount_kurus is null or p_amount_kurus < 0 then raise exception 'Gecersiz tutar'; end if;

  update public.fixed_expense_periods
     set amount_kurus = p_amount_kurus,
         note = coalesce(p_note, note),
         status = 'draft',
         confirmed_by = null,
         confirmed_at = null
   where id = p_period_id;

  perform public.write_audit(v_fp.tenant_id, 'fixed_expense.update', 'fixed_expense_periods', p_period_id,
    format('Sabit gider donemi guncellendi: %s TL', round(p_amount_kurus / 100.0, 2)), null);
end;
$$;

-- Ayin tum taslak donemlerini onayla (istege bagli tek kalem)
create or replace function public.confirm_fixed_expense_periods(
  p_tenant_id uuid, p_year smallint, p_month smallint, p_fixed_expense_id uuid default null
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  perform public.authorize(p_tenant_id, array['owner']);

  update public.fixed_expense_periods
     set status = 'confirmed', confirmed_by = auth.uid(), confirmed_at = now()
   where tenant_id = p_tenant_id
     and period_year = p_year and period_month = p_month
     and status = 'draft'
     and (p_fixed_expense_id is null or fixed_expense_id = p_fixed_expense_id);

  get diagnostics v_count = row_count;
  perform public.write_audit(p_tenant_id, 'fixed_expense.confirm', 'fixed_expense_periods', null,
    format('Sabit giderler onaylandi: %s/%s (%s kalem)', p_year, p_month, v_count), null);
  return v_count;
end;
$$;

-- =====================================================================
-- KAR / ZARAR RAPORU
-- Net satis - SMM (ortalama maliyet) = brut kar
-- - sabit giderler (aylik donem; onayli/tahmini; kismi ay oranlanir)
-- - degisken giderler (is_fixed_expense_payment = false olan expense islemleri)
-- =====================================================================
create or replace function public.profit_loss(
  p_tenant_id uuid, p_from date, p_to date
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from_ts timestamptz := p_from::timestamptz;
  v_to_ts timestamptz := (p_to + 1)::timestamptz;
  v_sales bigint;
  v_cogs bigint;
  v_gross bigint;
  v_variable bigint;
  v_fixed bigint := 0;
  v_fixed_est bigint := 0;
  v_fixed_conf bigint := 0;
  v_net bigint;
  v_month date;
  v_next date;
  v_month_end date;
  v_days integer;
  v_ov_start date;
  v_ov_end date;
  v_ov_days integer;
  v_year smallint;
  v_mon smallint;
  v_fe public.fixed_expenses%rowtype;
  v_fp public.fixed_expense_periods%rowtype;
  v_amt bigint;
  v_prev bigint;
  v_est boolean;
  v_prorated bigint;
begin
  perform public.authorize(p_tenant_id, array['owner', 'accountant', 'manager']);
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Gecersiz tarih araligi'; end if;

  select coalesce(sum(case when t.is_reversal then -t.amount_kurus else t.amount_kurus end), 0)::bigint
    into v_sales
  from public.transactions t
  where t.tenant_id = p_tenant_id and t.type = 'sale' and not t.is_cancelled
    and t.occurred_at >= v_from_ts and t.occurred_at < v_to_ts;

  select coalesce(round(sum(case when t.is_reversal then -1 else 1 end * ti.qty * ti.unit_cost_kurus)), 0)::bigint
    into v_cogs
  from public.transaction_items ti
  join public.transactions t on t.id = ti.transaction_id
  where t.tenant_id = p_tenant_id and t.type = 'sale' and not t.is_cancelled
    and t.occurred_at >= v_from_ts and t.occurred_at < v_to_ts;

  select coalesce(sum(case when t.is_reversal then -t.amount_kurus else t.amount_kurus end), 0)::bigint
    into v_variable
  from public.transactions t
  where t.tenant_id = p_tenant_id and t.type = 'expense' and not t.is_cancelled
    and t.is_fixed_expense_payment = false
    and t.occurred_at >= v_from_ts and t.occurred_at < v_to_ts;

  -- sabit giderler: aylik donemler uzerinden (kismi ay oranli)
  v_month := date_trunc('month', p_from)::date;
  while v_month <= p_to loop
    v_next := (v_month + interval '1 month')::date;
    v_month_end := (v_next - interval '1 day')::date;
    v_days := (v_month_end - v_month) + 1;
    v_ov_start := greatest(v_month, p_from);
    v_ov_end := least(v_month_end, p_to);
    v_ov_days := (v_ov_end - v_ov_start) + 1;
    v_year := extract(year from v_month)::smallint;
    v_mon := extract(month from v_month)::smallint;

    for v_fe in
      select * from public.fixed_expenses fe
      where fe.tenant_id = p_tenant_id
        and (
          fe.is_active = true
          or exists (
            select 1 from public.fixed_expense_periods fp2
            where fp2.fixed_expense_id = fe.id and fp2.period_year = v_year and fp2.period_month = v_mon
          )
        )
    loop
      select * into v_fp from public.fixed_expense_periods fp
      where fp.fixed_expense_id = v_fe.id and fp.period_year = v_year and fp.period_month = v_mon;

      if found then
        v_amt := v_fp.amount_kurus;
        v_est := (v_fp.status = 'draft');
      else
        v_est := true;
        select fp3.amount_kurus into v_prev
        from public.fixed_expense_periods fp3
        where fp3.fixed_expense_id = v_fe.id and fp3.status = 'confirmed'
          and (fp3.period_year, fp3.period_month) < (v_year, v_mon)
        order by fp3.period_year desc, fp3.period_month desc
        limit 1;
        v_amt := coalesce(v_prev, v_fe.amount_kurus);
      end if;

      v_prorated := round(v_amt::numeric * v_ov_days / v_days)::bigint;
      v_fixed := v_fixed + v_prorated;
      if v_est then
        v_fixed_est := v_fixed_est + v_prorated;
      else
        v_fixed_conf := v_fixed_conf + v_prorated;
      end if;
    end loop;

    v_month := v_next;
  end loop;

  v_gross := v_sales - v_cogs;
  v_net := v_gross - v_fixed - v_variable;

  return jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'net_sales_kurus', v_sales,
    'cogs_kurus', v_cogs,
    'gross_profit_kurus', v_gross,
    'fixed_expenses_kurus', v_fixed,
    'fixed_expenses_confirmed_kurus', v_fixed_conf,
    'fixed_expenses_estimated_kurus', v_fixed_est,
    'variable_expenses_kurus', v_variable,
    'net_profit_kurus', v_net,
    'gross_margin_pct', case when v_sales > 0 then round(v_gross * 100.0 / v_sales, 2) else null end,
    'net_margin_pct', case when v_sales > 0 then round(v_net * 100.0 / v_sales, 2) else null end
  );
end;
$$;

-- =====================================================================
-- ODEME DENGESI (donem ici giris/cikis + acik alacak/borc)
-- =====================================================================
create or replace function public.payment_balance(
  p_tenant_id uuid, p_from date, p_to date
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from_ts timestamptz := p_from::timestamptz;
  v_to_ts timestamptz := (p_to + 1)::timestamptz;
  v_inflow bigint;
  v_outflow bigint;
  v_in_by_method jsonb;
  v_out_by_method jsonb;
  v_receivables bigint;
  v_payables bigint;
begin
  perform public.authorize(p_tenant_id, array['owner', 'manager', 'accountant']);
  if p_from is null or p_to is null or p_from > p_to then raise exception 'Gecersiz tarih araligi'; end if;

  select coalesce(sum(case when t.is_reversal then -t.amount_kurus else t.amount_kurus end), 0)::bigint
    into v_inflow
  from public.transactions t
  where t.tenant_id = p_tenant_id and t.type in ('sale', 'collection') and t.method <> 'credit'
    and not t.is_cancelled and t.occurred_at >= v_from_ts and t.occurred_at < v_to_ts;

  select coalesce(sum(case when t.is_reversal then -t.amount_kurus else t.amount_kurus end), 0)::bigint
    into v_outflow
  from public.transactions t
  where t.tenant_id = p_tenant_id and t.type in ('purchase', 'payment', 'expense') and t.method <> 'credit'
    and not t.is_cancelled and t.occurred_at >= v_from_ts and t.occurred_at < v_to_ts;

  select coalesce(jsonb_object_agg(method, total), '{}'::jsonb) into v_in_by_method
  from (
    select t.method::text as method,
           sum(case when t.is_reversal then -t.amount_kurus else t.amount_kurus end)::bigint as total
    from public.transactions t
    where t.tenant_id = p_tenant_id and t.type in ('sale', 'collection') and t.method <> 'credit'
      and not t.is_cancelled and t.occurred_at >= v_from_ts and t.occurred_at < v_to_ts
    group by t.method
  ) s;

  select coalesce(jsonb_object_agg(method, total), '{}'::jsonb) into v_out_by_method
  from (
    select t.method::text as method,
           sum(case when t.is_reversal then -t.amount_kurus else t.amount_kurus end)::bigint as total
    from public.transactions t
    where t.tenant_id = p_tenant_id and t.type in ('purchase', 'payment', 'expense') and t.method <> 'credit'
      and not t.is_cancelled and t.occurred_at >= v_from_ts and t.occurred_at < v_to_ts
    group by t.method
  ) s;

  select coalesce(sum(greatest(balance_kurus, 0)), 0)::bigint,
         coalesce(sum(greatest(-balance_kurus, 0)), 0)::bigint
    into v_receivables, v_payables
  from public.customer_balances
  where tenant_id = p_tenant_id;

  return jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'inflow_kurus', v_inflow,
    'outflow_kurus', v_outflow,
    'net_kurus', v_inflow - v_outflow,
    'inflow_by_method', v_in_by_method,
    'outflow_by_method', v_out_by_method,
    'open_receivables_kurus', v_receivables,
    'open_payables_kurus', v_payables
  );
end;
$$;

-- =====================================================================
-- YAKIN MUSTERI TAVSIYESI (is modu konumu)
-- =====================================================================
create or replace function public.nearby_customers(
  p_tenant_id uuid, p_lat double precision, p_lng double precision, p_radius_km double precision default 10
) returns table (
  cari_id uuid,
  name text,
  phone text,
  address text,
  distance_km double precision,
  balance_kurus bigint,
  last_visit_at timestamptz,
  last_sale_at timestamptz,
  score double precision
)
language sql
stable
security definer
set search_path = public
as $$
  with base as (
    select
      c.id as cari_id,
      c.name,
      c.phone,
      c.address,
      c.latitude,
      c.longitude,
      6371 * 2 * asin(sqrt(
        power(sin(radians((c.latitude - p_lat) / 2)), 2) +
        cos(radians(p_lat)) * cos(radians(c.latitude)) *
        power(sin(radians((c.longitude - p_lng) / 2)), 2)
      )) as distance_km,
      coalesce(cb.balance_kurus, 0)::bigint as balance_kurus,
      (select max(v.visited_at) from public.visits v where v.customer_supplier_id = c.id) as last_visit_at,
      (select max(t.occurred_at) from public.transactions t
        where t.customer_supplier_id = c.id and t.type = 'sale' and not t.is_cancelled) as last_sale_at
    from public.customers_suppliers c
    left join public.customer_balances cb on cb.customer_supplier_id = c.id and cb.tenant_id = c.tenant_id
    where c.tenant_id = p_tenant_id and c.is_active = true
      and c.latitude is not null and c.longitude is not null
  ), scored as (
    select
      b.*,
      (
        case when b.balance_kurus > 0 then 40 else 0 end
        + case when b.last_visit_at is null or b.last_visit_at < now() - interval '14 days' then 20 else 0 end
        + greatest(0, 30 - b.distance_km * 3)
      )::double precision as score
    from base b
    where b.distance_km <= p_radius_km
  )
  select s.cari_id, s.name, s.phone, s.address, s.distance_km, s.balance_kurus, s.last_visit_at, s.last_sale_at, s.score
  from scored s
  order by s.score desc, s.distance_km asc
  limit 20;
$$;
