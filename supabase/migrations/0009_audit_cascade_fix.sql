-- =====================================================================
-- Asistan - 0009: Denetim tetikleyicisi isletme silme (cascade) duzeltmesi
-- Isletme silinirken cascade ile silinen memberships/cari/jobs/periods
-- satirlari audit_logs'a yazmaya calisip FK hatasi veriyordu.
-- =====================================================================
-- 0002_functions.sql icindeki audit_changes fonksiyonu guncel govdeyle
-- yeniden olusturulur (0002 duzenlendigi icin burada tekrar tanimlanir).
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
