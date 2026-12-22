-- =====================================================================
-- Asistan - 0005: Mobil ihtiyac duyulan ek okuma fonksiyonlari
-- =====================================================================

-- Cari listesi + bakiye (tum aktif uyeler kullanabilir; staff kendi islemlerinden bagimsiz bakiye gorur)
create or replace function public.list_customer_balances(p_tenant_id uuid)
returns table (
  cari_id uuid,
  name text,
  type public.cari_type,
  phone text,
  address text,
  payment_term_days integer,
  balance_kurus bigint,
  last_transaction_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.authorize(p_tenant_id, null);

  return query
  select
    c.id,
    c.name,
    c.type,
    c.phone,
    c.address,
    c.payment_term_days,
    coalesce(cb.balance_kurus, 0)::bigint,
    (select max(t.occurred_at) from public.transactions t
      where t.tenant_id = p_tenant_id and t.customer_supplier_id = c.id and not t.is_cancelled)
  from public.customers_suppliers c
  left join public.customer_balances cb
    on cb.customer_supplier_id = c.id and cb.tenant_id = c.tenant_id
  where c.tenant_id = p_tenant_id and c.is_active = true
  order by c.name;
end;
$$;

revoke execute on function public.list_customer_balances(uuid) from public, anon;
grant execute on function public.list_customer_balances(uuid) to authenticated;

-- Vadesi gecmis / yaklasan alacaklar (proaktif bildirim ve brifing icin)
-- Vade: musteri odeme vadesi + islem tarihi. Tahsilatlar FIFO yerine toplam bakiye baz alinir.
create or replace function public.due_receivables(p_tenant_id uuid, p_days_ahead integer default 7)
returns table (
  cari_id uuid,
  name text,
  phone text,
  balance_kurus bigint,
  oldest_credit_sale_at timestamptz,
  due_at timestamptz,
  days_overdue integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.authorize(p_tenant_id, array['owner', 'manager', 'accountant']);

  return query
  with open_cari as (
    select cb.customer_supplier_id, cb.balance_kurus
    from public.customer_balances cb
    where cb.tenant_id = p_tenant_id and cb.balance_kurus > 0
  ),
  oldest as (
    select t.customer_supplier_id, min(t.occurred_at) as occurred_at
    from public.transactions t
    join open_cari oc on oc.customer_supplier_id = t.customer_supplier_id
    where t.tenant_id = p_tenant_id and t.type = 'sale' and t.method = 'credit' and not t.is_cancelled
    group by t.customer_supplier_id
  )
  select
    c.id,
    c.name,
    c.phone,
    oc.balance_kurus,
    o.occurred_at,
    o.occurred_at + make_interval(days => c.payment_term_days),
    greatest(0, extract(day from now() - (o.occurred_at + make_interval(days => c.payment_term_days)))::integer)
  from open_cari oc
  join public.customers_suppliers c on c.id = oc.customer_supplier_id
  join oldest o on o.customer_supplier_id = oc.customer_supplier_id
  where o.occurred_at + make_interval(days => c.payment_term_days) <= now() + make_interval(days => p_days_ahead)
  order by o.occurred_at asc;
end;
$$;

revoke execute on function public.due_receivables(uuid, integer) from public, anon;
grant execute on function public.due_receivables(uuid, integer) to authenticated;

-- Is listesi + yardimci alanlar (staff yalnizca kendi islerini gorur; RLS jobs'a da uygulanir)
create or replace view public.job_overview
with (security_invoker = true) as
select
  j.id,
  j.tenant_id,
  j.customer_supplier_id,
  c.name as customer_name,
  c.phone as customer_phone,
  j.title,
  j.description,
  j.status,
  j.assigned_to,
  j.opened_at,
  j.due_at,
  j.closed_at,
  j.labor_kurus,
  (
    j.labor_kurus + coalesce((
      select sum(round(ji.qty * ji.unit_price_kurus))
      from public.job_items ji where ji.job_id = j.id
    ), 0)
  )::bigint as total_kurus,
  coalesce((
    select sum(case when t.is_reversal then -t.amount_kurus else t.amount_kurus end)
    from public.transactions t
    where t.job_id = j.id and t.type = 'collection' and not t.is_cancelled
  ), 0)::bigint as paid_kurus,
  j.created_by,
  j.created_at
from public.jobs j
left join public.customers_suppliers c on c.id = j.customer_supplier_id;
