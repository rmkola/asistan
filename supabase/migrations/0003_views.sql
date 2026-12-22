-- =====================================================================
-- Asistan - 0003: Gorunumler (view) ve okuma yardimcilari
-- =====================================================================

-- Cari bakiye: pozitif = musteri bize borclu, negatif = biz tedarikciye borcluyuz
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

-- Tek cari bakiyesi (RLS'ten bagimsiz, yetki kontrollu okuma - alt kullanici da kullanabilir)
create or replace function public.get_customer_balance(p_customer_id uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tenant uuid;
  v_balance bigint;
begin
  select c.tenant_id into v_tenant from public.customers_suppliers c where c.id = p_customer_id;
  if v_tenant is null then
    raise exception 'Cari bulunamadi';
  end if;
  perform public.authorize(v_tenant, null);

  select coalesce(sum(
    (case when t.is_reversal then -1 else 1 end) *
    (case
       when t.type = 'sale' and t.method = 'credit' then t.amount_kurus
       when t.type = 'purchase' and t.method = 'credit' then -t.amount_kurus
       when t.type = 'collection' then -t.amount_kurus
       when t.type = 'payment' then t.amount_kurus
       else 0
     end)
  ), 0)::bigint
  into v_balance
  from public.transactions t
  where t.tenant_id = v_tenant and t.customer_supplier_id = p_customer_id and t.is_cancelled = false;

  return v_balance;
end;
$$;

-- Dusuk stoklu urunler (owner/manager/accountant/staff hepsi gorebilir - stok gorunurlugu)
create or replace view public.low_stock_products
with (security_invoker = true) as
select
  p.id,
  p.tenant_id,
  p.name,
  p.unit,
  p.stock_qty,
  p.min_stock_qty,
  p.sale_price_kurus,
  p.avg_cost_kurus
from public.products_services p
where p.kind = 'product'
  and p.is_active = true
  and p.track_stock = true
  and p.min_stock_qty > 0
  and p.stock_qty <= p.min_stock_qty;

-- Gunluk kullanici aktivite ozeti (web: alt kullanici takibi)
create or replace view public.user_daily_activity
with (security_invoker = true) as
select
  t.tenant_id,
  t.created_by as user_id,
  (t.occurred_at at time zone 'Europe/Istanbul')::date as day,
  count(*) filter (where t.type = 'sale') as sale_count,
  coalesce(sum(t.amount_kurus) filter (where t.type = 'sale'), 0)::bigint as sale_total_kurus,
  count(*) filter (where t.type = 'collection') as collection_count,
  coalesce(sum(t.amount_kurus) filter (where t.type = 'collection'), 0)::bigint as collection_total_kurus,
  count(*) filter (where t.type = 'expense') as expense_count,
  count(*) filter (where t.is_cancelled or t.is_reversal) as cancel_count
from public.transactions t
where t.created_by is not null
group by t.tenant_id, t.created_by, (t.occurred_at at time zone 'Europe/Istanbul')::date;
