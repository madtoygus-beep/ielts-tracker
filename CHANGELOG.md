# Maxima Individual · Değişiklik günlüğü

## B0 · 27 Aralık 2026

Ortak çalışma dalı, araç başlangıç talimatları, devir notu, iş planı, mimari harita, test kaydı ve yerel sahiplik denetimi eklendi. Uygulama davranışı değişmedi. Sonraki iş B1 envanteri.

## Kurumsal referans · 79e90f1

Öğretmen ödev kayıtları hızlandırıldı. Admin sonuçları istek üzerine yükleniyor. Öğrenci panelinin tekrarlanan durum sorguları azaltıldı.

## B0 · B1 öncesi geri dönüş noktası

Yayın için kullanıcıdan o sürüme ve hedefe açık onay alınacağı her iki araç için kaydedildi. Proje geçmişi ve iki kaynak kopyası yerel olarak yedeklendi. Geliştirme ve canlı uygulama kodu değişmedi.

## B1 · 27 Aralık 2026

Reading'in kurumsal ve bireysel bağımlılıkları karşılaştırıldı. Beş koruma testi eklendi. Teslim isteği kesildiğinde duran sayaç, bireysel profil ve puanlama farkları [B1 raporunda](B1_READING.md) kayıtlı. Uygulama kodu değişmedi. GitHub gönderimi ve yayın yapılmadı.

## B1.1 · 27 Aralık 2026

Reading teslimi doğrulanamazsa sayaç işlemeye devam ediyor. Süre sonunda yanıtlar kilitleniyor. Öğrenci bağlantı döndüğünde kaydını tekrar gönderebiliyor. Kurumsal sunucu ve kurallar değişmedi. Yalnızca yerelde doğrulandı.

## B2 · 27 Aralık 2026

Bireysel profil, paket, öğrenciye özel hak ve bağımsız Reading kaynağı için sunucu kontrolleri eklendi. Arşivli veya silinmekte olan öğrenciye erişim kapatıldı. Puanlamada okulun çoklu seçim kuralı kullanılıyor. Bozuk iki seçimli soru anahtarları reddediliyor. Okuldaki teslim uyarısı bağlantı hatası ile erişim reddini ayırıyor. Okul verileri, teslim işlevi ve güvenlik kuralları değişmedi. Bireysel pratik ve ödeme kapalı.

## B3 · Sunucu · 27 Aralık 2026

Bireysel Reading için hazırlık, tek hakla başlatma, ayrı içerik kopyası, sürümlü taslak, doğrulamalı sekme devri, son onaylı cevapları teslim etme ve gerekçeli tek iade eklendi. Pilot seçimi eksikse yeni başlangıç kapalı. Okulun sınav ve teslim kodu değişmedi.

## B3 · Kapanış · 27 Aralık 2026

Süre bitiminde önceden alınmış kaydın tamamlanması için 2,5 saniyelik kapanış payı eklendi. Bu pay yeni cevap kabul etmez. Kayıt yanıtı cevabın saklanıp saklanmadığını açıkça bildiriyor. Sekme devri, diğer sekme kaydetmeyi sürdürse de çalışıyor ve en yeni taslağı döndürüyor. Onay bekleyen cevapları cihazda saklayan oturum yöneticisi eklendi, henüz ekrana bağlı değil. Okulun sınav ve teslim kodu değişmedi.

## B4 · 27 Aralık 2026

Okulun Reading görünümü ortak bileşene ayrıldı ve bireysel deneme aynı ekrana bağlandı. Bireysel panele sınav listesi, devam etme ve geçmiş eklendi. Pilot kapalıyken ve geçmiş yokken eski bilgilendirme ekranı kalıyor. Teslim edilen denemede cevaplar inceleniyor. Kaydedilemeyen cevaplar kendiliğinden yeniden gönderiliyor. Okulun yetki, taslak, süre ve teslim kodu değişmedi.

## B5 · 27 Aralık 2026

On kabul senaryosu iki hesap türüyle doğrulandı. Her sekme gönderilmemiş cevapları ayrı yedekliyor. Bir sekmenin kaydı diğerinin yedeğini silmiyor, kapanan sekmenin yedeği sonraki açılışta öğrenciye sunuluyor. Sunucu ve okul kodu değişmedi.

## B6 hazırlığı · 27 Aralık 2026

Kapalı pilot için yayın sırası, durma koşulları ve geri dönüş planı yazıldı. Ekranın gösteremeyeceği eksik bireysel Reading içerikleri başlangıçta reddediliyor. Okul kodu değişmedi. Yayın yapılmadı.

## Yönetici iadesi · 27 Aralık 2026

Self-Study Manager paneline Reading attempts sekmesi eklendi. Yönetici denemeleri arayabiliyor ve gerekçe yazarak teknik iade yapabiliyor. Okul kodu değişmedi. Yayın yapılmadı.

## İlk canlı pilot adımı · 27 Aralık 2026

Kullanıcı onayıyla `0a36ef9` sürümünden yalnızca `selfStudyReading` işlevi canlıya yayınlandı. Pilot kapalı, web ve diğer işlevler değişmedi.

## Web yayını · 27 Aralık 2026

Kullanıcı onayıyla `58b64be` canlıya çıktı. Okulun Reading ekranı artık ortak dosyadan çalışıyor, bireysel ekranlar pilot kapalı olarak yayında.

## Ücretsiz pakete hak verme · 27 Aralık 2026

Self-Study Manager panelindeki elle hak verme listesi artık ücretsiz etkin paketleri de gösteriyor. `5371965` olarak canlıya yayınlandı.

## Telefon düzeltmesi · 27 Aralık 2026

Reading ve Listening'de Türkçe klavyeyle yazılan İ ve ı harfleri artık puan kaybettirmiyor. Cevap kutuları iPhone'da sayfayı büyütmüyor, otomatik büyük harf ve düzeltme kapalı. Reading tesliminden sonra puan hemen görünüyor. Okul dahil. `342ab6b` olarak canlıya yayınlandı. Deneme sınavının puanlama işlevi yayınlanmadı, orada yalnızca ekran değişti.

## Yayın sonrası boş ekran · 27 Aralık 2026

Yeni sürüm yayınlanırken açık kalan sayfa artık boş ekranda kalmıyor. Kendini bir kez yeniliyor, açılamazsa yenileme düğmesi gösteriyor. Bütün hesap türleri için geçerli. `854ae3e` olarak canlıya yayınlandı.

## Deneme sınavı puanlaması · 28 Aralık 2026

Deneme sınavında Türkçe klavyeyle yazılan İ ve ı harfleri artık puan kaybettirmiyor. `submitMockSecure` canlıda, eski puanlar değişmedi.

## Codex incelemesi ve düzeltmeler · 28 Aralık 2026

Codex'in sekiz bulgusu doğrulanıp düzeltildi. Sınavdan çıkarken son cevap kaydediliyor, geç yanıt süreyi geri almıyor, ekranda çözülemeyecek sınav hak harcamadan reddediliyor. Öğretmen analizi kısa cevapları ve kısmi puanı sunucuyla aynı sayıyor. İki şıklı soruda "Partly correct (1/2)" yazıyor. Telefonda üst başlık görünmediğinde süre köşede kalıyor, Writing kutuları iPhone'da sayfayı büyütmüyor. Kayıtlı puanlar değişmedi. Yayın yapılmadı.

## Yayın · 61fd8e0 · 28 Aralık 2026

İnceleme düzeltmeleri canlıya alındı: `selfStudyReading` işlevi ve web. Diğer işlevler ve pilot ayarı değişmedi.

## Hesap silme kontrolü · 28 Aralık 2026

Kalıcı silmenin bilerek durdurulmuş olduğu görüldü, planlanan yayın yapılmadı. Önizleme, ret ve silme gövdesi için emülatör testi eklendi. Uygulama davranışı değişmedi.

## Bireysel hesap silme yolu · 28 Aralık 2026

Bireysel öğrenci hesabı için ayrı kalıcı silme yolu eklendi. Önce hesabı kilitliyor, okul belgelerine yazmıyor, okul bağı olan hesabı reddediyor. Okul hesaplarında kalıcı silme durdurulmuş olarak kaldı. Bireysel hesabın geri yüklenmesi artık başlamış bir silmeyi geri alamıyor. Yayın yapılmadı.

## Yayın · f78f6b6 · 28 Aralık 2026

Bireysel hesap silme yolu canlıya alındı: `restoreManagedUser`, `permanentlyDeleteManagedUser`, `getManagedUserDeletionPreview`. Web, pilot ayarı ve diğer 97 işlev değişmedi. Hiçbir hesap silinmedi.

## Virgüllü sayı cevapları · 28 Aralık 2026

Reading puanlaması, liste olarak kaydedilen kabul edilen cevapları artık virgülden bölmüyor. Reading ekranı kendi kopyası yerine ortak cevap kuralını kullanıyor. Okulun mevcut kayıtlarında puan değişmez. Kullanıcı onayıyla `b8385e4` sürümünden `selfStudyReading` ve web yayınlandı.

## Okulda virgüllü sayı cevapları · 28 Aralık 2026

Okuldaki Padel sınavı 5. soruda "35,000,000", 6. soruda "the plants" cevabını da kabul ediyor. Bunun için `b8385e4` sürümünden `submitReadingSecure` ve `submitMockSecure` yayınlandı. Eski puanlar ve web değişmedi.

## B7.1 · Bireysel Listening ve Vocabulary · 29 Aralık 2026

- Bireysel öğrenciler Listening ve Vocabulary'yi okulla aynı ekranlarda çözebiliyor. Tek hak, sunucu süresi, taslak, kurtarma, sonuç ve gerekçeli iade Reading ile aynı. Panel ve yönetim üç modülü gösteriyor, her modülün denemeleri ayrı listeleniyor.
- Ses ve haritalar yalnızca denemenin sahibine, yetkisi her parçada denetlenerek veriliyor. Yenilemede ses kaldığı saniyeye dönüyor.
- Okulun Listening ve Vocabulary sayfaları ortak ekrana ayrıldı. Vocabulary kutularında telefon klavyesinin düzeltmesi kapandı, başka görünüm değişmedi.
- `a161fe7` sürümünden altı bireysel işlev ve web yayınlandı. Yeni modüllerin pilotu kapalı.

## B7.2 · Bireysel Writing · 29 Aralık 2026

- Bireysel öğrenciler Writing'i okulla aynı ekranda çözebiliyor. Teslimden sonra isteğe bağlı bir yapay zekâ raporu var, ayrı anahtar ve aylık sınırla. Panel ve yönetim Writing'i kelime sayısı ve tahmini bandla gösteriyor.
- Okulun Writing sayfası ortak ekrana ayrıldı, görünüm ve davranış aynı.
- `28708c2` sürümünden iki yeni işlev ve web yayınlandı. Pilot ve yapay zekâ anahtarı kapalı.

## B8 · Son saniyeler ve Writing modeli · 29 Aralık 2026

- Süreli sınavlarda onay ve uyarılar artık sayfanın içinde, saati ve otomatik kaydı durdurmuyor. Web `7d34401` sürümünden yayınlandı.
- Sağlayıcının kapattığı yapay zekâ Writing modeli değiştirildi (`f14550d`). Yönerge ve sınırlar aynı. Dört işlev yayınlandı. Yeni ölçüt adayı hedefini tutturamadığı için yayınlanmadı.

## B9.1 · Speaking eşitlemesi · 29 Aralık 2026 · yayınlanmadı

- Bireysel Speaking aynı anda tek sekmede cevaplanıyor, başka sekme veya cihazda onayla sürdürülebiliyor. Taşınan, iade edilen veya teslim edilen sınav açık sayfada da doğru ekranı gösteriyor.
- Speaking ekranında kurtarılan ses uyarısı, süre sonu düğmesi ve bağlantı kopunca takılan yeniden deneme düzeltildi. Bu düzeltmeler okulun ekranında da geçerli.

## B9 · Bireysel Speaking · 29 Aralık 2026

- Bireysel öğrenci Speaking'i okulun ekranında çözebiliyor: soru başına sunucu süresi, tek hak, cihazda kurtarma, teslimden sonra yalnızca kendi kayıtlarını dinleme. Band ve yapay zekâ yok.
- Yönetici, paylaşılmış bir Mock'un Speaking bölümünü kopyalayabiliyor, denemeleri görüp iade edebiliyor. Hesap silme ses kayıtlarını da siliyor.
