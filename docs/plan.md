# Asistan - Uygulama Plani (Kilitli)

## Hedef
Telefonla konusarak veya yazarak satis, tahsilat, odeme, gider, veresiye, stok ve is kaydi tutan; onaydan sonra kaydeden; on muhasebe + kisisel asistan gorevi goren Android uygulamasi. Web panelden raporlama, kar/zarar, sabit gider yonetimi ve alt kullanici takibi yapilir.

Hedef kitle: telefon kullanabilen ustalar, tamirciler, esnaf.

## Kesinlesen Kararlar
- Android native (React Native / Expo), offline kuyruk
- Backend: Supabase (Postgres, RLS, telefon OTP, Storage, Edge Functions)
- AI: hibrit - uygulama kontoru ile varsayilan saglayici + isteyen kullanici kendi API anahtari (BYOK, sifreli)
- AI saglayici bagimsiz adaptorler: OpenAI, Gemini, Anthropic, DeepSeek, yerel/uyumlu
- SMM: agirlikli ortalama maliyet (urun bazinda alislarla guncellenir, satista o anki ortalamadan dusulur)
- Hizmet = iscilik + parca; satista parca stoktan duser, iscilik maliyeti `cost` alanindan gelir
- Sabit giderler: yalnizca sahip; web + mobil/sesli; alt kullanicilar erisemez (RLS + UI + AI yetki kontrolu)
- Sabit gider aylik guncelleme: ay basinda onceki tutarlar taslak kopyalanir, sahip degisenleri onaylar; onaylanmamis donem raporda "tahmini" isaretlenir
- Alt kullanicilar gorev takibi icin: yeni musteri ekler, is acar/tamamlar, yaptigi isi ve aldigi parayi girer; kar/maliyet/sabit gider/rapor gormez
- Token siniri: AI saglayici kotasi/kontoru (saglayici yanitindaki kalan kota + uygulama gunluk/aylik token butcesi); %80 ve %100 uyarilari, sahibe web'de kullanim grafigi
- WhatsApp: yalnizca "Paylas -> Asistan" (Android paylasim menusu); bildirim dinleme yok
- Konum: yalnizca "Is Modu" acikken; arka planda surekli takip yok
- Mail: once IMAP (uygulama sifresi), Gmail API Faz 2

## Roller ve Yetkiler
| Yetki | owner | staff (alt kullanici) | accountant |
|---|---|---|---|
| Cari/musteri ekleme | evet | evet | hayir |
| Is/gorev acma, tamamlama | evet | evet | hayir |
| Satis, tahsilat, odeme, gider girme | evet | evet (limit dahilinde) | hayir |
| Iptal/duzeltme | evet | sadece kendi kaydi, yetki verilmisse | hayir |
| Stok goruntuleme | evet | evet | evet |
| Sabit giderler, kar/zarar, tum raporlar | evet | hayir | evet (salt okunur) |
| Alt kullanici yonetimi, aktivite takibi | evet | hayir | hayir |

## MVP Kapsami
- Sesli/klavye komut -> taslak -> onay -> kayit; geri alma
- Cari, is/gorev, satis, tahsilat, odeme, gider, stok giris/cikis, sorgulama
- Sabit giderler ve aylik donem onayi
- Kar/zarar raporu (web), gunluk/haftalik/aylik odeme dengesi
- Proaktif asistan: gunluk brifing, aksam ozeti, vadesi gelen borc, dusuk stok, token/kota uyarilari; sessiz saat tercihi
- Is modu + konum: yakindaki borclu / ziyareti gecikmis musteri tavsiyesi
- Paylas -> Asistan: gelen metin -> ozet/musteri eslesmesi -> istenirse taslak islem/hatirlatici (onayla)
- IMAP mail ozeti (secili gonderen/konu)
- Web: raporlar (ciro, tahsilat, borc yaslandirma, en cok satan, dusuk stok, nakit akisi, kar/zarar), sabit gider ekrani, alt kullanici ve is takibi, kota/entegrasyon gorunumu, Excel/PDF
- KVKK izin/aydinlatma metinleri, offline kuyruk, rol tabanli RLS

## Faz 2
Gmail API, iOS, e-fatura, muhasebeci disa aktarimi, sube, gelismis rota optimizasyonu, fis OCR.

## Sesli Akis Ornegi
"Ahmet'e 2 tane filtre sattim, 500 lira" -> Cari: Ahmet, 2x Filtre, 500 TL, stoktan dusecek -> "Evet" -> kayit + sesli ozet.

## Veri Modeli (ozet)
`tenants`, `users`, `memberships` + yetkiler, `customers_suppliers` + adres/konum, `products_services` (tip, `cost_price`, `avg_cost`, stok), `stock_movements`, `jobs`, `job_items`, `transactions`, `fixed_expenses`, `fixed_expense_periods`, `expense_categories`, `reminders`, `attachments`, `audit_logs`, `ai_usage`, `ai_budgets`, `assistant_messages`, `assistant_schedules`, `visits`, `location_samples` (cihazda), `integrations`, `external_messages`, `payment_terms`.

Ilkeler: para kuruş bazli tamsayi (bigint) veya numeric; append-only ledger; iptal = ters kayit; tum tablolarda RLS + `tenant_id`; ortalama maliyet ve stok hareketi veritabani fonksiyonu icinde atomik guncellenir.

## Asamalar
1. Kurulum: workspace, klasorler, git, lint/tsconfig, `.env.example`, README (0.5 gun)
2. Veri katmani: migration, RLS, ortalama maliyet, sabit gider donemi, view'lar (3-4 gun)
3. `packages/core`: islem, cari, stok/ortalama maliyet, kar-zarar, sabit gider donemi, odeme dengesi, vade + birim testleri (4-5 gun)
4. `packages/ai` + Edge Function: adaptorler, JSON sema, yedekleme, kota/butce, BYOK sifreleme (4 gun)
5. Mobil MVP: auth (telefon OTP), gunluk ozet, sesli/klavye + onay, is/cari/stok, gecmis/geri alma, offline kuyruk (10-12 gun)
6. Mobil proaktif + is modu: bildirim/brifing, tercihler, odeme dengesi, kota uyarisi, konum/ziyaret tavsiyesi, paylas menusu, IMAP (8-10 gun)
7. Web panel: raporlar, kar/zarar, sabit gider, alt kullanici/is takibi, kota/entegrasyon (8-9 gun)
8. Test, EAS Android build, Play izin gerekceleri, KVKK, kullanim kilavuzu (3-4 gun)

Toplam: ~8-9 hafta yogun gelistirme.

## Riskler ve Onlemler
- Ses tanima (gurultu/aksan): kisa komutlar, alan sozlugu, duzeltme ekrani, saglayici degistirme
- Yanlis kayit: onay + geri alma + islem gecmisi
- Stok dogrulugu: sayim/duzeltme, geri alma zorunlu
- AI maliyeti: model yonlendirme, onbellek, BYOK, gunluk butce
- Play politika: konum yalnizca is modunda, acik izin, politika beyani; WhatsApp icin bildirim dinleme yok
- Gmail API dogrulama suresi: IMAP oncelikli
- KVKK: konum, mesaj, mail icin ayri aydinlatma; veri minimizasyonu; Supabase'te TR bolgesi yok (Frankfurt) - yurt disi aktarim sartlarina uygun metin
