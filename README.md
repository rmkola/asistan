# Asistan

Esnaf, usta ve tamirciler icin yapay zeka destekli sesli kisisel asistan ve on muhasebe uygulamasi.

- **Mobil (Android):** React Native / Expo - sesli veya klavyeyle satis, tahsilat, odeme, gider, veresiye, stok ve is kaydi
- **Web:** Next.js - raporlar, kar/zarar, aylik sabit giderler, alt kullanici ve is takibi, AI kota/BYOK yonetimi
- **Backend:** Supabase (Postgres + RLS + Edge Functions + Storage)
- **AI:** Saglayici bagimsiz gateway (OpenAI, Gemini, Anthropic, DeepSeek, yerel) + hibrit kullanim (uygulama kontoru / kullanicinin kendi anahtari)

Guvenlik ilkesi: AI hicbir zaman onaysiz kayit yazamaz. Her komut once taslak olur, kullanici onaylar, kayit sonrasi geri alinabilir.

## Klasor Yapisi

```
Asistan/
├─ apps/
│  ├─ mobile/      Expo (Android oncelikli) uygulamasi
│  └─ web/         Next.js yonetim ve rapor paneli
├─ packages/
│  ├─ core/        Platform bagimsiz domain mantigi (para, stok, ortalama maliyet, kar/zarar, odeme dengesi)
│  └─ ai/          AI saglayici adaptorleri, semalar, kota/butce mantigi
├─ supabase/
│  ├─ migrations/  Sema, RLS, fonksiyonlar, view'lar (0001-0006)
│  └─ functions/   Edge Functions (ai-gateway, mail-sync)
├─ docs/           Plan, mimari, kurulum kilavuzu, KVKK ve Play notlari
├─ .env.example    Ortam degiskenleri ornegi
└─ package.json    npm workspaces kok dosyasi
```

## Hizli Baslangic

Gereksinimler: Node.js >= 20, npm >= 10, Git.

```powershell
cd C:\Sources\Asistan
npm install
npm run build:packages
npm test
```

Kurulumun tam adimlari (Supabase projesi, migration, Edge Function secrets, mobil ve web ortamlari, ilk test senaryosu):
**[docs/kurulum-kilavuzu.md](docs/kurulum-kilavuzu.md)**

## Gelistirme Durumu

- [x] 1. Asama - Proje iskeleti, workspace, araclar
- [x] 2. Asama - Supabase semasi, RLS, fonksiyonlar, view'lar (migration dosyalari hazir; Supabase projesine baglaninca `db push`)
- [x] 3. Asama - Cekirdek domain + 57 birim testi
- [x] 4. Asama - AI gateway (packages/ai + ai-gateway ve mail-sync Edge Functions, 23 test)
- [x] 5. Asama - Mobil MVP (giris, isletme kurulumu, asistan sohbeti/ses, onay karti, cariler, isler, stok, gecmis/iptal, cevrimdisi kuyruk)
- [x] 6. Asama - Proaktif asistan (brifing/ozet), is modu/konum, paylas menusu, IMAP, token uyarilari, BYOK
- [x] 7. Asama - Web panel (ozet, kar/zarar, satis/nakit raporlari, sabit giderler, alt kullanicilar, ekip takibi, AI kota/BYOK, Excel/PDF)
- [x] 8. Asama - Birim testler, web uretim derlemesi, mobil bundle dogrulamasi, KVKK ve Play notlari, kurulum kilavuzu

## Canli Ortam

- **Supabase projesi:** `zrvzzpiztbhpwohxlpgs` (eu-west-1 / Dublin; Supabase'in bu hesap icin sectigi bolge). `0001..0009` migration'lari uygulandi.
- **Edge Functions:** `ai-gateway` ve `mail-sync` deploy edildi. Secrets: `BYOK_ENCRYPTION_KEY`, `AI_PROVIDER_ORDER`, `DEFAULT_AI_PROVIDER`.
- **Auth:** e-posta girisi acik (ucretsiz plan nedeniyle varsayilan sihirli baglanti akisi + uygulama tarafinda `asistan://login-callback` deep link destegi). Telefon girisi icin SMS saglayici (Twilio vb.) tanimlanmasi gerekir.
- **AI saglayicisi:** Henuz anahtar tanimli degil; web panelden BYOK veya sunucu secrets ile en az bir anahtar eklenince komutlar calisir.
- **Dogrulanan backend akislari (test verisiyle, sonra temizlendi):** `create_tenant`, cari/urun ekleme, `create_purchase` (ortalama maliyet), `create_sale` (stok dusumu + SMM), `record_collection`, `get_customer_balance`, `payment_balance`, `profit_loss`, `ai-gateway` (`quota`, `list_byok`, oturumsuz/anahtarsiz hata davranisi), `mail-sync` (`sync` -> aktif entegrasyon yok).

## Dogrulama Durumu

- `npm test` (kok): 7 dosya, 80 test geciyor.
- `apps/mobile`: `npx tsc --noEmit` temiz; `npx expo export --platform android` basarili.
- `apps/web`: `npx tsc --noEmit`, `npm run lint` ve `npm run build` basarili.
- **Cihazda test gerekli:** Gercek telefon giris/OTP e-posta teslimi, sesli komut (mikrofon izni + konusma tanima), paylasim menusu ve bildirimler native/development build ve gercek cihaz gerektirir.

## Dokumanlar

- [docs/plan.md](docs/plan.md) - Kilitli urun plani
- [docs/mimari.md](docs/mimari.md) - Katmanlar, RLS, muhasebe kurallari, mobil/web akislari
- [docs/kurulum-kilavuzu.md](docs/kurulum-kilavuzu.md) - Adim adim kurulum ve test
- [docs/kvkk-aydinlatma.md](docs/kvkk-aydinlatma.md) - KVKK aydinlatma metni taslagi
- [docs/play-store-notlari.md](docs/play-store-notlari.md) - Play izin gerekceleri ve test listesi
