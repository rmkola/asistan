# Asistan - Mimari ve Veri Akisi Ozeti

## Katmanlar
```
[Mobil Expo (Android)] --RPC--> [Supabase Postgres + RLS] <--RPC-- [Web Next.js]
        |                                                              |
        +--- fetch --> [Edge Function: ai-gateway] <--- fetch ---------+ (kota, BYOK)
        +--- fetch --> [Edge Function: mail-sync]  (IMAP tarama)
                       |
                       +--> OpenAI / Gemini / Anthropic / DeepSeek / yerel
```

## Guvenlik Modeli
- Tum tablolarda RLS acik; `tenant_id` bazli izolasyon.
- Yazma islemleri dogrudan tabloya degil, yetki kontrollu `security definer` RPC'lere gider:
  - `create_sale`, `create_purchase`, `record_collection`, `record_payment`, `record_expense`
  - `adjust_stock`, `cancel_transaction` (ters kayit + stok iadesi)
  - `ensure_fixed_expense_periods`, `update_fixed_expense_period`, `confirm_fixed_expense_periods` (yalnizca owner)
  - `profit_loss`, `payment_balance`, `nearby_customers`, `due_receivables`, `list_customer_balances`
- `transactions` append-only: `is_cancelled` + ters kayit (`is_reversal`, `reverses_id`). Cari bakiye, nakit akisi ve kar/zarar hesaplari ters kayitlari isaretle toplar.
- AI hicbir zaman yazmaz: `ai-gateway` yalnizca JSON taslak dondurur; kullanici onaylayinca mobil uygulama ilgili RPC'yi cagirir.
- `ai_credentials.encrypted_api_key` ve `integrations.encrypted_secret` AES-GCM (`v1.<iv>.<ciphertext>`) ile sifrelidir; istemci bu kolonlari okuyamaz.

## On Muhasebe Kurallari
- **Para:** kuruş cinsinden `bigint`. `numeric(16,4)` ortalama maliyet / birim maliyet.
- **Stok ve maliyet:** `products_services.stock_qty` ve `avg_cost_kurus`. Alis (`create_purchase`) agirlikli ortalama maliyeti gunceller: `(eski_stok*eski_ort + yeni_adet*yeni_birim_maliyet)/(eski_stok+yeni_adet)`; eski stok <= 0 ise ortalama = giris maliyeti.
- **Satis:** kalem maliyeti satis anindaki `avg_cost_kurus` (urun) veya `cost_price_kurus` (hizmet/iscilik) olarak `transaction_items.unit_cost_kurus` alanina yazilir; SMM buradan hesaplanir. Stok `out` hareketi olusur.
- **Hizmet + parca:** ayni satista `kind='service'` (iscilik) ve `kind='product'` (parca) kalemleri birlikte bulunur.
- **Cari bakiye:** veresiye satis (+), tahsilat (-), veresiye alis (-), tedarikci odemesi (+). Pozitif = musteri bize borclu.
- **Odeme dengesi:** donem ici nakit giris/cikis (veresiyeler haric), yontem kirilimi, acik alacak/borc toplami.
- **Sabit giderler:** `fixed_expenses` tanim + `fixed_expense_periods` aylik donem. Ay basinda onceki onayli tutar (yoksa tanimli tutar) taslak olarak uretilir. Onayli = kesin; taslak/satir yok = tahmini. Kismi aylarda gun bazli oranlanir.
- **Kar/zarar:** Net satis - SMM = brut kar; - sabit giderler (kesin + tahmini) - degisken giderler (`expense` ve `is_fixed_expense_payment = false`) = net kar/zarar. `is_fixed_expense_payment = true` olan gider islemleri nakit akisinda cikis, kar/zararda ise sabit gider donemleri uzerinden sayilir (cift sayim yok).

## Domain Testleri
`packages/core` icindeki saf TypeScript fonksiyonlari SQL mantiginin aynisini uygular ve 80 birim testiyle dogrulanir (`npm test`). Ayni formuller:
- `stock.ts`: agirlikli ortalama maliyet, satis/alis kalemleri, stok dusumu
- `cari.ts`: cari bakiyesi
- `paymentBalance.ts`: odeme dengesi
- `fixedExpenses.ts`: donem cozumleme, taslak uretimi, oranlama
- `profitLoss.ts`: kar/zarar
- `nearby.ts`: haversine, yakin musteri puani
- `quota.ts`: token kotasi esikleri (%80 / %100) ve bildirim tekrari
- `quietHours.ts`: sessiz saatler, `jobs.ts`: is durumlari

## AI Gateway (`supabase/functions/ai-gateway`)
- Isteklede bulunan islem `action`: `parse_command | summarize | briefing | suggest | match_customer | reply | quota | set_byok | delete_byok | list_byok`.
- Saglayici secimi: once tenant'in BYOK anahtarlari (aktif olanlar), yoksa sunucudaki `appProvidersFromEnv()` (sirayla, hata halinde sonraki saglayiciya gecer).
- Model yonlendirme: komut anlama `strong`, ozet/brifing/oneri/eslestirme `cheap` model.
- Butce: `credential_source=app` isteklerinde gunluk/aylik `ai_budgets` kontrol edilir; limit dolunca 402 `quota_exceeded`.
- Kullanim her cagrida `ai_usage` tablosuna yazilir; saglayici yanit basliklarindaki kalan kota `remaining_quota` alanina kaydedilir.
- Sabit gider niyeti (`set_fixed_expense`) staff/manager icin `unknown`'a cevrilir; yalnizca owner kullanabilir.

## Mobil Uygulama Akislari
- **Kimlik dogrulama:** Supabase telefon veya e-posta OTP. Ilk giris -> `create_tenant`.
- **Asistan sohbeti:** mesaj `parse_command`'a gider -> yazma niyetleri `DraftCard` olarak onay bekler -> `executeDraft` (`packages/core` + RPC). `create_sale` icin urun adi eslestirmesi cari/urun listesi uzerinden yapilir; bulunamazsa net hata doner.
- **Cevrimdisi kuyruk:** yazma RPC'leri ag hatasinda AsyncStorage kuyruguna alinir; uygulama one geldiginde/baglanti geldiginde `flushQueue` sirali dener. Kalici (yetki/veri) hatalari kuyruktan cikarilir ve kullaniciya bildirilir.
- **Proaktif asistan:** uygulama Asistan sekmesi acikken veya one geldiginde `runProactiveIfDue` calisir; sabah brifingi / aksam ozeti zamani geldiyse ve sessiz saatte degilse verileri toplar, `briefing` goreviyle ozet uretir, yerel bildirim gosterir ve sohbete ekler. Ayni gun tekrar uretmez. Ayrica yerel olarak gunluk tekrarlayan bildirim planlanir (uygulama kapaliyken hatirlatici).
- **Is modu:** `NearbyScreen` is modu acilinca konum izni ister, `getCurrentCoords` + `nearby_customers` RPC ile puanli liste gosterir; "Ugradim" `visits` kaydi olusturur. Is modu kapaninca konum alinmaz.
- **Paylas > Asistan:** `expo-share-intent` gelen metni `external_messages` (source=share) olarak kaydeder ve Mesajlar sekmesini acar.
- **IMAP:** `mail-sync` configure/sync/delete; senkronize edilen mail ozetleri Mesajlar listesine duser. Ozetleme ve musteri eslestirme `ai-gateway` uzerinden istege bagli yapilir.
- **Sesli yanit:** `expo-speech` (tr-TR); Ayarlar'daki tercih uygulamada iki alt cubuktan da acilip kapatilabilir.

## Web Panel
- `PanelShell`: oturum + `getMyContext`; role gore menu filtreler; staff icin mobil yonlendirmesi.
- Raporlar dogrudan RPC (`profit_loss`, `payment_balance`, `due_receivables`, `nearby_customers` gibi) ve RLS'li tablo sorgulariyla uretilir.
- Kar/zarar sayfasi aylik seri icin 12 ay boyunca `profit_loss` cagirir; grafikte ve tabloda tahmini sabit gider vurgulanir.
- Excel/PDF disa aktarim istemci tarafinda (`xlsx`, `jspdf` + `jspdf-autotable`).
- Alt kullanici ekleme: `/api/team/invite` sunucu rotasi service role ile kullanici olusturur/bulur ve `memberships` + `assistant_schedules` kaydini yazar; cagiranin owner oldugunu dogrular.
- Kota/BYOK: `ai-gateway` uzerinden `quota`, `list_byok`, `set_byok`, `delete_byok`; token butceleri `ai_budgets` tablosuna dogrudan (owner RLS) yazilir.
