# Asistan - Kurulum ve Calistirma Kilavuzu

## 0. Gereksinimler
- Node.js >= 20, npm >= 10, Git
- Supabase hesabi (ucretsiz plan yeterli; Frankfurt bolgesi onerilir)
- Android icin: Expo Go (prototip) veya EAS Build / Android Studio (native moduller icin gerekli)
- Supabase CLI (npx ile de kullanilabilir)

## 1. Depo ve Paketler
```powershell
cd C:\Sources\Asistan
npm install
npm run build:packages      # @asistan/core ve @asistan/ai -> dist
npm test                    # 80 birim testi
```

## 2. Supabase Projesi
1. https://supabase.com adresinden yeni proje olusturun (region: Frankfurt / eu-central-1).
2. Project Settings > API bolumunden su degerleri alin:
   - Project URL (SUPABASE_URL)
   - anon public key (SUPABASE_ANON_KEY)
   - service_role key (SUPABASE_SERVICE_ROLE_KEY) - **gizli tutun**
   - Database connection string (SUPABASE_DB_URL)
3. Authentication > Providers:
   - Phone: etkinlestirin (SMS saglayici: Twilio/MessageBird vb. ucretli olabilir). Test icin Email daha pratiktir.
   - Email: etkinlestirin; mobil ve web ayni hesabi kullanir.
   - URL Configuration: Site URL = web panelinizin adresi (yerelde `http://localhost:3000`), Redirect URLs: `http://localhost:3000/**`.
   - Email OTP icin e-posta sablonunda 6 haneli kod (`{{ .Token }}`) bulundugu surece web/mobil kodu girebilir. Yalnizca baglanti geliyorsa e-postadaki baglantiyla web paneline girip oturum acilir.

## 3. Semayi Uygulama
```powershell
npx supabase login
npx supabase link --project-ref <proje-ref>
npx supabase db push
```
Bu komut `supabase/migrations/0001..0006` dosyalarini uygular: sema, RPC'ler, view'lar, RLS politikalar, tetikleyiciler.

### Ilk sahip hesabi
Uygulamayi acip e-posta (veya telefon) ile giris yapin. Ilk girisinizde "Isletmeni tanimlayalim" ekrani gelir; isletme adini girince `create_tenant` RPC'si sizi `owner` olarak ekler. Web panele de ayni e-posta ile (e-posta ile giris yapmadiysaniz once mobilde e-posta OTP'yi bir kez dogrulayin veya ekip sayfasindan e-posta daveti ekleyin) girersiniz.

## 4. Edge Functions ve Gizli Anahtarlar
`.env` dosyasini `.env.example`'dan kopyalayip doldurun, sonra:
```powershell
npx supabase secrets set --env-file .env
npx supabase functions deploy ai-gateway
npx supabase functions deploy mail-sync
```
Gerekli secrets:
- `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY` (en az biri)
- `LOCAL_AI_BASE_URL`, `LOCAL_AI_API_KEY` (opsiyonel, OpenAI uyumlu yerel sunucu)
- `AI_PROVIDER_ORDER` (opsiyonel; varsayilan `openai,gemini,anthropic,deepseek,local`)
- `BYOK_ENCRYPTION_KEY`: 32 byte base64. Uretmek icin:
  ```powershell
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```
  Bu anahtar degisirse kayitli BYOK ve IMAP sifreleri cozulemez; guvenli saklayin.
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` Edge Function ortaminda otomatik bulunur (Supabase saglar). Gerekirse `secrets set` ile ayrica ekleyin.

Not: `ai-gateway` ayni zamanda `quota`, `set_byok`, `delete_byok`, `list_byok` islemlerini de sunar. `ai_budgets` tablosuna web panelden gunluk/aylik token limiti girilmezse butce sinirsizdir (saglayici kotasi yine uygulanir).

## 5. Mobil Uygulama (apps/mobile)
```powershell
cd apps\mobile
npm install
Copy-Item .env.example .env
# .env icine EXPO_PUBLIC_SUPABASE_URL ve EXPO_PUBLIC_SUPABASE_ANON_KEY yazin
npx expo start
```
- **Expo Go:** temel ekranlar calisir; ancak `expo-speech-recognition`, `expo-share-intent` gibi ozel moduller tam dogrulama icin gelistirme derlemesi (development build) veya EAS Build ister.
- **Native build:**
  ```powershell
  npm install -g eas-cli
  eas login
  eas build:configure
  eas build --platform android --profile development
  ```
- `app.json` icindeki paket adi `com.asistan.app`; yayin oncesi kendi alan adiniza gore degistirin.
- Sesli komut: Asistan ekranindaki `MIC` dugmesi. Klavye ile de komut yazilabilir.
- Paylas > Asistan: WhatsApp'ta mesaja basili tutun > Paylas > Asistan. Metin "Mesajlar / Mail" sekmesine duser.
- IMAP mail: Ayarlar > Mesajlar / Mail > IMAP Mail Bagla (Gmail icin uygulama sifresi; 2 adimli dogrulama acik olmali).

## 6. Web Panel (apps/web)
```powershell
cd apps\web
npm install
Copy-Item .env.example .env.local
# NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY doldurun
npm run dev        # http://localhost:3000  -> /login
npm run build      # uretim derlemesi
```
- `SUPABASE_SERVICE_ROLE_KEY` yalnizca sunucu tarafinda (`/api/team/invite`) kullanilir; istemciye asla sizmaz. Vercel/Netlify'da Environment Variables bolumunde tanimlayin.
- Roller: owner (her sey), manager (raporlar, stok/urun yonetimi, ekip takibi; sabit giderleri goremez/degistiremez), accountant (tum raporlar + sabit giderler salt okunur), staff (web paneline erisemez; mobil kullanir).

## 7. Ilk Doldurma Onerisi (uygulamayi denemek icin)
1. Mobil > Stok: ornek urun ("Yag filtresi", alis 150 TL, satis 250 TL, min stok 5) ve hizmet ("Yag degisimi isciligi", maliyet 50 TL, satis 300 TL) ekleyin.
2. Cariler: "Ahmet Yilmaz" ekleyin.
3. Asistan: "Ahmet'e 2 filtre sattim, 500 lira veresiye" -> taslagi onaylayin. Cari bakiyesi 500 TL artar, stok 2 azalir.
4. Asistan: "Ahmet'ten 200 lira tahsil ettim" -> onaylayin.
5. Asistan: "10 tane filtre aldim, tanesi 150 lira" -> onaylayin. Ortalama maliyet guncellenir.
6. Web > Aylik Sabit Giderler: "Kira 15000" ekleyin, onaylayin.
7. Web > Kar / Zarar: bu ay icin net satis, SMM, sabit gider ve net kar gorunur.
8. Web > Alt Kullanicilar: calisan ekleyin, mobilde onunla giris yapip is acin; web > Ekip Takibi'nde izleyin.

## 8. Sorun Giderme
- **"Bu isletmeye erisim yetkiniz yok" / bos liste:** Migration'larin uygulandigini ve kullanicinin `memberships` tablosunda aktif kaydi oldugunu kontrol edin.
- **Sesli komut calismiyor:** Cihazda Google konusma tanima hizmeti etkin mi, mikrofon izni verildi mi? Klavyeyle deneyin.
- **AI yanit vermiyor:** `ai-gateway` deploy edildi mi, en az bir saglayici anahtari secret olarak girildi mi? Mobil > Ayarlar > Kota bolumunu ve Edge Function loglarini (Supabase Dashboard > Edge Functions > Logs) kontrol edin.
- **Web'de kota bilgisi alinamiyor:** `ai-gateway` deploy edilmemis veya oturum gecersiz olabilir; yeniden giris yapin.
- **Metro paket hatasi:** Kok klasorde `npm run build:packages` calistirin (web/mobil `@asistan/core` paketini `dist` uzerinden okur).
- **Paylas menusu gorunmuyor:** `expo-share-intent` icin native build (Expo Go degil) gereklidir; Android'de uygulama bir kez acildiktan sonra paylas menusunde "Asistan" gorunur.

## 9. Guvenlik Kontrol Listesi
- `SUPABASE_SERVICE_ROLE_KEY` ve `BYOK_ENCRYPTION_KEY` repoya girmez, mobil uygulamaya konmaz.
- Service role key yalnizca web sunucusu ve Supabase Edge Functions ortaminda bulunur.
- `ai_credentials` ve `integrations.encrypted_secret` istemciye kapali (RLS + kolon yetkileri).
- Iptal islemleri ters kayit olusturur; hicbir kayit fiziksel silinmez (denetim izi korunur).
