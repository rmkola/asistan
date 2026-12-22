-- =====================================================================
-- Asistan - 0008: service_role yetkileri (Edge Functions ve web sunucu API'si)
-- Edge Functions (ai-gateway, mail-sync) ve /api/team/invite service_role ile
-- calisir; bu projede bu rol icin tablo yetkileri otomatik verilmedigi icin
-- acikca verilir. service_role RLS'i zaten atlar.
-- =====================================================================

grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Gelecekte eklenecek tablo/sequence/fonksiyonlar icin
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
