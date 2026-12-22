# Google Play Yayin Notlari (Taslak)

## Uygulama Kimligi
- Ad: Asistan
- Paket: `com.asistan.app`
- Aciklama onerisi: "Esnaf ve ustalar icin sesli komutla calisan on muhasebe, stok ve is takibi asistani."

## Izin Gerekceleri (Play Console > Hassas izinler)

### Mikrofon / Konusma Tanima (`RECORD_AUDIO`)
- **Kullanim:** Sesli komut dugmesine basildiginda satis, tahsilat, gider, stok gibi kayitlari konusarak girmek ve sesli yanit vermek.
- **Verinin kullanimi:** Ses doğrudan metne cevrilir; kayit kalici saklanmaz. Cihaz uzerinde tanima yoksa isletim sistemi tanima servisi kullanilir.
- **Play mesaji:** "Asistan, sesli komutlari dinlemek ve metne cevirmek icin mikrofon iznini; anlasilabilir yanitlar okumak icin metin-konusma ozelligini kullanir. Ses kaydi saklanmaz."

### Konum (`ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`)
- **Kullanim:** Yalnizca kullanicinin actigi "Is Modu" sirasinda, yakinindaki borclu veya ziyareti gecikmis musterilere ugrama tavsiyesi ve "ugradim" ziyaret kaydi.
- **Arka plan konum izni talep EDILMEZ.** Is modu kapandiginda konum alinmaz.
- **Video gerekcesi onerisi:** Is modunu acma, izin isteme, yakin musteri listesinin gosterilmesi, kapatma.

### Bildirimler (`POST_NOTIFICATIONS`)
- Sabah brifingi, aksam ozeti, vadesi gelen alacak, dusuk stok, yapay zeka kota uyarilari. Sessiz saatler kullanici tercihine gore uygulanir.

### Paylasim Menusu (`expo-share-intent`, `text/plain`)
- WhatsApp veya diger uygulamalardan metin paylasilarak Asistan'a gonderilir; mesaj listelenir, kullanici isterse ozetlenir/eslestirilir.
- Bildirim dinleme (NotificationListenerService) veya erisilebilirlik servisi KULLANILMAZ. Tam WhatsApp sohbet gecmisi okunmaz.

## Hassas Olmayan / Standart
- Internet: Supabase ve AI gateway cagrilari.
- `expo-secure-store`: oturum bilgisi cihazda guvenli saklama (biyometrik/keystore tabanli).
- `expo-speech`: sesli yanit okuma (cihaz TTS).

## Veri Guvenligi Formu (Data Safety) On Ozeti
- Toplanan: ad/telefon/e-posta, islem kayitlari, musteri bilgileri, paylasilan mesaj metinleri, konum (istege bagli, is modu), cihaz kimligi, AI kullanim verisi.
- Sifreli iletim: Evet.
- Kullanici silme talebi: isletme sahibi e-posta ile basvurabilir; hesap ve isletme verileri silinir (yasal saklama haric).
- Veri paylasimi: altyapi (Supabase), kullanici tarafindan secilen AI saglayicilari, istege bagli IMAP mail sunucusu.
- Cocuklara yonelik degildir.

## Dikkat Edilecekler
- Izni talep etmeden once baglami aciklayan ekran gosterin (sesli komut dugmesi, is modu ekrani, ayarlar).
- Play aciklamasinda "veresiye defteri + on muhasebe + sesli asistan" net anlatilmali.
- Gelistirici hesabi: ticari hesap; KVKK aydinlatma metni ve gizlilik politikasi URL'si zorunlu.
- EAS Build icin `eas.json` olusturup `eas build --platform android` kullanin; ilk build'de `app.json` icindeki `extra.eas.projectId` gerekir.

## Test Kontrol Listesi
1. Telefon veya e-posta OTP ile giris.
2. Isletme olusturma.
3. Sesli komut: "Ahmet'e 2 filtre sattim 500 lira" -> taslak -> onayla -> gecmiste gorunur.
4. Veresiye satis sonrasi cari bakiyesi artar.
5. Is acma, parca ekleme, tamamlama ve tahsilat.
6. Stok dusumu ve dusuk stok uyarisi.
7. Islem iptali (stok geri doner).
8. Ayarlar: sabit gider guncelleme ve onaylama (sahip), staff icin gorunmemesi.
9. Is modu izin akisi ve yakin musteri listesi.
10. Paylas menusunden metin gonderimi.
11. IMAP yapilandirma ve senkronizasyon.
12. Sessiz saatlerde bildirim gelmemesi.
