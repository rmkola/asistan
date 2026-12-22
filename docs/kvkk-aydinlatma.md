# Asistan - KVKK Aydinlatma Metni (Taslak)

> Bu metin taslaktir; yayindan once hukuk danismaniniza inceletin. Uygulama icinde ilk girişte ve izin isteklerinden once gosterilmelidir.

## 1. Veri Sorumlusu
Asistan uygulamasini kullandiginiz isletme ("Isletme") veri sorumlusudur. Uygulama, Isletme adina veri isleyen teknik hizmet saglayicisi tarafindan isletilmektedir.

## 2. Islenen Kisisel Veriler
- **Kimlik ve iletisim:** ad soyad, telefon numarasi, e-posta adresi, isletme unvani, adres.
- **Islem verileri:** musteri/tedarikci kayitlari, satis, tahsilat, odeme, gider, stok ve is/gorev kayitlari, tutarlar, odeme yontemi, tarih-saat.
- **Musteri iletisim verileri:** paylasilan mesaj metinleri (WhatsApp vb. "Paylas > Asistan" yoluyla), IMAP baglantisi kurulduysa secili gonderen/konulardan gelen mail baslik ve ozetleri. Tam mail govdesi ve ekler saklanmaz.
- **Konum verisi:** yalnizca kullanicinin "Is Modu"nu acik tuttugu sure boyunca alinan anlik konum; musteri adres noktalari ve ziyaret kayitlari.
- **Cihaz ve kullanim verileri:** cihaz kimligi, oturum bilgileri, islem denetim kayitlari (kim, ne zaman, hangi kaydi girdi/duzeltti/iptal etti).
- **Ses kaydi:** sesli komutlar cihaz uzerindeki konusma tanima servisi veya ucuncu taraf konusma tanima servisiyle metne cevrilir; uygulama kalici ses kaydi saklamaz.
- **Yapay zeka kullanim verileri:** saglayici, model, token sayisi, kota bilgisi.

## 3. Islama Amaclari ve Hukuki Sebepler
- Sozlesmenin ifasi: on muhasebe, stok, is takibi, raporlama, alt kullanici yonetimi (KVKK m.5/2-c).
- Mesru menfaat: dolandiricilik/istismar tespiti, denetim izi, sistem guvenligi (m.5/2-f).
- Acik riza: konum (is modu), paylasilan mesaj/mail icerikleri, sesli komutlarin bulut tabanli tanimasi (m.5/1). Bu ozellikler riza verilmeden de temel islevlerle kullanilabilir; izinler istendigi anda geri cekilebilir.
- Hukuki yukumluluk: vergi ve muhasebe mevzuati geregi saklama (m.5/2-c).

## 4. Verilerin Aktarilmasi
- Altyapi: Supabase (PostgreSQL, depolama, kimlik dogrulama) - sunucular Avrupa Bir Bolgesi'nde (Frankfurt) barindirilmaktadir. Yurt disina aktarim, KVKK m.9 kapsaminda aydinlatma ve gerekli taahhutlerle yapilir.
- Yapay zeka saglayicilari: uygulama kontoru ile secilen saglayicilar (OpenAI, Google, Anthropic, DeepSeek veya kendi sunucunuzdaki yerel model) ve kullanici tarafindan tanimlanan saglayicilar. Saglayicilara yalnizca komut metni ve gerekli baglam (isletme/musteri/urun adlari) gonderilir. Saglayicilarla sifir-saklama/egitimde kullanmama taahhutleri aranir.
- Konusma tanima: cihaz uzerinde tanima varsa cevrimdisi yapilir; yoksa isletim sisteminin/ucuncu taraf servislerin tanima servisi kullanilir.

## 5. Saklama Sureleri
- Islem, cari, stok, is kayitlari: Isletme hesabi aktif oldugu sure ve yasal saklama sureleri boyunca.
- Denetim kayitlari: en az 2 yil.
- Konum ornekleri: cihazda kisa sure; ziyaret kayitlari Isletme silene kadar.
- Paylasilan mesaj/mail ozetleri: kullanici silene kadar (en fazla 12 ay onerilir; panelden/mobil ayarlardan silinebilir).
- AI kullanim kayitlari: 12 ay.

## 6. Ilgili Kisilerin Haklari
KVKK m.11 uyarinca; verilerinize erisim, duzeltme, silme, islemeye itiraz, rizayi geri cekme ve aktarim yapilan taraflari ogrenme haklarina sahipsiniz. Basvurularinizi Isletme yetkilisine veya uygulama destek adresine iletebilirsiniz.

## 7. Guvenlik
Sifreli iletisim, rol tabanli yetkilendirme (RLS), API anahtarlarinin AES-GCM ile sifrelenmesi, erisim denetim kayitlari ve yetki sinirlari (alt kullanicilar sabit gider, kar/zarar ve maliyet bilgilerine erisemez).

## 8. Alt Kullanicilar ve Musteri Bilgilendirmesi
Alt kullanici eklenirken Isletme, calisanini bu metin hakkinda bilgilendirmekle; Isletme'nin musteri/tedarikci verilerini hukuka uygun sekilde toplamis olmakla yukumludur. Uygulama, musteri kayitlarina telefon ile yapilan sesli komutlar da dahil olmak uzere yalnizca Isletme'ye hizmet amaciyla islenir.

## 9. Cihaz Izinleri
- Mikrofon / konusma tanima: sesli komut icin (yalnizca kullanici mikrofon dugmesine bastiginda veya sesli yanit acikken).
- Bildirimler: brifing, vadesi gelen alacak, dusuk stok ve kota uyarilari icin.
- Konum: yalnizca Is Modu acikken; kapatildiginda konum alinmaz.

## 10. Iletisim
Isletme adi: ____________________
Yetkili: ____________________
E-posta: ____________________
Telefon: ____________________
