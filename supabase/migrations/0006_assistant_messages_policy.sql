-- =====================================================================
-- Asistan - 0006: Asistan mesajlari icin yazma politikasi guncellemesi
-- Mobil uygulama, kullanici komutlarini ve asistanin yanitlarini (brifing dahil)
-- kendi sohbet gecmisine yazar. Kullanici yalnizca kendi mesajlarini ekleyebilir.
-- =====================================================================

drop policy if exists assistant_messages_insert_user on public.assistant_messages;

create policy assistant_messages_insert_own on public.assistant_messages
  for insert to authenticated with check (
    user_id = auth.uid()
    and tenant_id = public.current_tenant_id()
    and direction in ('user', 'assistant')
  );

-- Denetim tetikleyicisi asistan mesajlarini loglamasin (gurultu ve icerik tekrari)
-- (mesajlar zaten assistant_messages tablosunda; audit_logs'ta yalnizca kritik varliklar tutulur)
