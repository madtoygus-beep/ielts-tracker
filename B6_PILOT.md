# B6 · Kapalı pilot planı

Bu belge yayın izni değildir. Her canlı adım, kullanıcının sürümü ve hedefi adıyla onaylamasını bekler. Komutlar yalnızca o onaydan sonra çalıştırılır.

## Kullanıcının seçecekleri

- Pilot Reading sınavları ve katılımcı bireysel hesaplar. Öneri iki sınav, üç ile beş öğrenci.
- Pilotun başlangıç zamanı ve ne kadar süreceği. İlk gün okul sınav saatlerinin dışında olmalı.
- Sorun bildiriminin geleceği kişi.

## Ne yayınlanır

| Parça | Değişiklik | Okula etkisi |
|---|---|---|
| Firebase işlevi | Yalnızca yeni `selfStudyReading`. | Canlıdaki 99 işlevin hiçbiri değişmez. |
| Web | Bireysel ekranlar ve ortak Reading görünümü. | **Okulun Reading ekranı da yeni dosyadan çalışır.** Asıl risk burada. |
| Firestore ve Storage kuralları | Değişiklik yok. Yeni koleksiyonlar istemciye kapalı. | Yayın gerekmez. |

`selfStudyPackages.js` içindeki diğer işlevlerin yayını pilot için şart değil. Eski sürümleri çalışmaya devam eder, başlangıç yetkisini `selfStudyReading` kendisi denetler.

**Pilot boyunca katılımcı hesabı kalıcı silinmez, gerekirse arşivlenir.** Canlıdaki silme işlevleri yeni `selfStudyReadingSlots` ve `selfStudyReadingSources` koleksiyonlarını bilmez. **Düzeltme · 28 Aralık 2026:** kalıcı silme canlıda ve yerelde bilerek durdurulmuş, çağrı hiçbir kaydı silmeden reddediliyor. Bireysel hesaplar için ayrı ve güvenli bir silme yolu aynı gün `f78f6b6` kaydından canlıya alındı, okul hesaplarında durdurma sürüyor. Ayrıntı [devir notunda](HANDOFF.md). `permanentlyDeleteManagedUser` ve `getManagedUserDeletionPreview` güncellemesi ayrı bir yayın ve ayrı bir onaydır. Canlı kaynakları sonradan `79df4bc` olarak bulundu.

## Canlı durum · 27 Aralık 2026, salt okunur kontrol

- **Web:** `www.maximatracker.com` ana dosyaları `79e90f1` kaydının yerel derlemesiyle aynı özet adlarını taşıyor. GitHub `main` de `79e90f1`. Vercel panelindeki dağıtım kaydına bakılmadı.
- **İşlevler:** 99 işlev, hepsi ACTIVE ve Node 22. Adları `79e90f1` ile aynı, `selfStudyReading` bu kontrolde yoktu.
- **İşlev sürümleri tek kayıttan değil.** Canlıda 21 ayrı sürüm var. 11 sürüm (44 işlev) bir Git kaydıyla eşleşti, 10 sürüm (55 işlev) eşleştirilemedi. Kullanıcı silme işlevleri de bunların arasında. Kaynakları bilinmiyor, bu yüzden toplu `--only functions` yayını yapılmaz.
- **Okul teslimi:** `submitReadingSecure` canlıda `2771159` kaydından. İşlevin gövdesi yereldekiyle aynı ve yeni ekran aynı alanları gönderiyor.

## Yayın kaydı

- **27 Aralık 2026, 21.23 · 3. adım tamam.** `0a36ef9` sürümünden `selfStudyReading` `maxima-tracker` projesine yayınlandı. Yayın öncesi `selfStudySettings/readingPilot` belgesi yoktu, yani pilot kapalı. Sonrasında 100 işlev var, önceki 99 işlevin sürüm özetleri aynı. Oturumsuz dört çağrı 401 ile reddedildi, canlı siteden çağrı izni doğru. Oturumlu canlı deneme yapılmadı, bu 5. ve 7. adımın işi.

- **27 Aralık 2026 · 4. adım tamam.** Kullanıcı onayıyla `58b64be` GitHub `main` dalına gönderildi, web canlıya çıktı. Canlı dosyaların adları bu kaydın Vercel ayarlarıyla yapılan yerel derlemesiyle aynı, 58 dosyanın hepsi açılıyor. Gönderimden önce 792/792 test geçti. Web geri dönüş sürümü `79e90f1`.
- **5. adım, öğrenci tarafı tamam · 27 Aralık 2026.** Kullanıcının deneme hesabı olarak doğruladığı okul öğrencisiyle tek gruplu, 10 dakikalık bir Reading çözüldü. Yenilemeden sonra cevap, not ve işaret geri geldi. Teslim yaklaşık 5 saniye sürdü, puan cevap anahtarıyla uyumlu (0/4), ödev tamamlananlara geçti. Eski 14 soruluk bir sonuç da açıldı. Konsol hatası yok.
- **5. adım, öğretmen tarafı tamam · 27 Aralık 2026.** Öğretmen aynı teslimi 0/4 olarak gördü. Cevap incelemesindeki dört öğrenci cevabı ve doğru cevap öğrenci ekranıyla aynı. Hiçbir kayıt değiştirilmedi.
- **5. adım, bireysel taraf tamam · 27 Aralık 2026.** Kullanıcının açtığı yeni bireysel deneme hesabı pilot kapalıyken eski bilgilendirme ekranını gördü. Canlı işlev oturumlu listeyi 200 ile döndürdü. Uydurma kimliklerle başlatma adresi reddedildi. Bireysel hesap okul ödevini, okul hesabı bireysel sayfayı açamadı. Bu hesap 7. adımda telefon denemesi için kullanılacak, pilot bitene kadar kalıcı silinmez.
- **5. adımın tamamı bitti.** Sırada 6. adım, sınav seçimi ve haklar. Canlıda okul Reading'inin diğer soru biçimleri çözülerek denenmedi.
- **6. adım tamam · 27 Aralık 2026.** Kullanıcı onayıyla `5371965` web'e yayınlandı, canlı panel artık ücretsiz pakete hak verebiliyor. İlk seçilen sınav ortak kütüphanede olmadığı için kullanıcı "A2B1 Test 5 V6 Reading 2 - Padel" sınavını seçti.
  - Bireysel kopya `mc_99dfe368e502c1e00295fb8156da40648b93a977`. Dört soru grubu var: paragraf eşleştirme, cümle tamamlama, iki çoklu seçim. Süresi henüz görülmedi.
  - "Pilot Reading" ücretsiz paketi yalnızca bu sınavla etkin. Hak yalnızca bireysel deneme hesabında, süresiz.
  - `selfStudySettings/readingPilot` belgesi hâlâ yok, pilot kapalı.
- **7. adım, pilot açıldı · 27 Aralık 2026, 22.27.** Kullanıcı onayıyla `selfStudySettings/readingPilot` belgesi `enabled: true` ve yalnızca Padel kimliğiyle oluşturuldu, geri okunarak doğrulandı. Kapatmak için `enabled` değeri `false` yapılır.
- **İlk canlı deneme · 27 Aralık 2026.** Kullanıcı deneme hesabıyla sınavı bilgisayardaki uygulama tarayıcısında çözüp teslim etti. Sınav süresi sayaca göre yaklaşık 20 dakika, hazırlık ekranındaki değer not edilmedi. 13/13 cevap yenilemeden sonra geri geldi. Puan 1/13, cevap anahtarıyla elle sayıldı ve doğru. Sonuç yeniden açılınca ve panelde aynı. İşlev günlüğünde hata yok.
  - Teslim düğmesi önce tepki vermedi. Neden sitede değil, Claude'un aynı sekmede onay penceresini geçici koduyla değiştirip bırakmasıydı. Sayfa yenilenince düzeldi. Canlı denemelerde sayfaya kod bırakılmaz, bırakıldıysa sayfa yenilenir.
  - İki şıklı soruda tek doğru şık 1 puan getiriyor, ama inceleme ekranı soruyu "Wrong" gösteriyor. Okul ekranında da aynı.
- **İlk canlı iade · 27 Aralık 2026, 22.35.** Deneme hesabının hakkı "Telefon denemesi" gerekçesiyle panelden geri verildi. Eski puan yönetici listesinde kaldı.
- **Telefon provası · 27 Aralık 2026.** Claude, uydurma içerikli demoda iPhone 18 Pro simülatörü (Safari) ve tarayıcının Android Chrome taklidiyle (375 × 812) denedi. Başlatma, seçim listesi, yenileme ve teslim geçti; puanlar beklenen gibi (iPhone 3/13, Android 12/13). iPhone'da başka uygulamaya geçip dönünce süre doğru sürdü. Android emülatörü kurulu değil, Android klavyesi denenmedi. Canlı hesap ve hak kullanılmadı. Bulunanlar (sonraki maddede yerelde düzeltildi):
  - **Türkçe klavye puan kaybettiriyor.** iPhone klavyesi ilk harfi büyütüp "İn" yazdı. Puanlama "İnsects" ve "ınsects" cevabını "insects" ile eşleştirmiyor, 0 veriyor. `functions/lib/grading.js` ortak olduğu için okul Reading ve Listening de etkilenir.
  - **iPhone'da sayfa büyüyor.** Cevap kutularının yazısı 14 piksel. Dokununca Safari yakınlaştırıyor, klavye açıkken süre görünmüyor, klavye kapanınca ve sayfa yenilenince sayfa büyük kalıyor. Eski okul ekranındaki kutular da aynı boyda.
  - **Teslimden sonra puan görünmüyor.** Sayfa bulunduğu yerde kalıyor, puan için yukarı kaydırmak gerekiyor.
- **Telefon düzeltmesi · 27 Aralık 2026, yalnızca yerel.** Reading ve Listening puanlaması Türkçe İ ve ı harflerini i sayar, okul ve deneme sınavı dahil. Vocabulary değişmedi. Cevap kutularında otomatik büyük harf ve düzeltme kapalı, dokunmatik ekranda yazı 16 piksel. Teslimden sonra sayfa başa döner. iPhone simülatöründe yakınlaştırma olmadı, "İnsects" puan aldı, puan ekranda göründü. Klavye açıkken süre hâlâ ekran dışında kalıyor, klavye kapanınca görünüyor.
  - **Yayın kapsamı.** Web ile adı verilerek `submitReadingSecure`, `submitListeningSecure`, `submitMockSecure` ve `selfStudyReading`. Önce işlevler, sonra web. İlk ikisi canlıda `2771159` kaydından ve gövdeleri yereldekiyle aynı. `submitMockSecure` canlı kaynağı yayından önce doğrulanmalı; doğrulanamazsa o işlev yayınlanmaz.
  - **Eski sonuçlar.** Kayıtlı puanlar değişmez. İnceleme işaretleri ekranda yeniden hesaplandığı için eski bir "İnsects" cevabı "Correct" görünürken kayıtlı puan eski kalabilir.
- **Telefon düzeltmesi canlıda · 27 Aralık 2026.** Kullanıcı onayıyla `342ab6b` sürümünden `submitReadingSecure`, `submitListeningSecure` ve `selfStudyReading`, ardından web yayınlandı. Diğer 97 işlevin sürümü değişmedi. Canlı 58 web dosyası bu sürümün derlemesiyle aynı.
  - **`submitMockSecure` bu yayında bırakıldı.** O günkü canlı sürümü 12 işlevlik bir grupta ve hiçbir Git kaydıyla eşleşmiyor. Bu grubun canlıda `MAXIMA_AI_WRITING_ENABLED` ve `MAXIMA_AI_WRITING_SPONSORED_AUTO_ENABLED` ayarları var, yerelde yok. **Güncelleme · 28 Aralık 2026:** kaynak ve ayarlar bulundu, aşağıya bak. O yayına kadar deneme sınavında İ/ı ile yazılan cevap puan almaz, ama inceleme ekranı doğru gösterebilir.
  - **Geri dönüş.** Web için önceki sürüm `5371965`. Okul Reading ve Listening işlevleri için `2771159`, `selfStudyReading` için `0a36ef9` kaydı.
- **İkinci canlı deneme · 27 Aralık 2026.** Yeni sürümle baştan sona tamamlandı, 2/13. Puan incelemedeki cevaplarla tutuyor: tek doğru, iki şıklı bir soru. Ağ kayıtlarına göre sınav bilgisayardaki tarayıcı panelinde başlatıldı, yani telefon denemesi sayılmaz. Tek hak kullanıldı.
- **Bulunan sorun, düzeltildi ve canlıda (`854ae3e`, 27 Aralık 2026).** Web yayınından önce açılmış bir sayfada başka ekrana geçilince eski dosya artık bulunamıyor (`Failed to fetch dynamically imported module`), hata yakalanmadığı için ekran boş kalabilir. Sayfa yenilenince düzelir. Bütün hesap türlerini her web yayınında etkileyebilir, bireysel çalışmadan önce de vardı. Düzeltme: sayfa dosyası bulunamazsa ekran kendini dakikada en çok bir kez yeniler, olmazsa "Reload page" düğmeli bir uyarı gösterir (`src/services/lazyPage.js`, `src/components/PageLoadBoundary.jsx`). Yayınlandığı anda açık olan eski sayfalar bu korumayı taşımaz, sonraki yayınlarda çalışır.
- **İkinci iade · 27 Aralık 2026, 23.22.** Hak "Gerçek telefon denemesi" gerekçesiyle panelden geri verildi. 2/13 puanı yönetici listesinde kaldı.
- **Üçüncü canlı deneme · 27 Aralık 2026.** Kullanıcı telefonda teslim ettiğini bildirdi. Panelde 23.25 başlangıçlı, teslim edilmiş, 1/13 sonuçlu deneme görünüyor. Bilgisayardaki panelde sınav ekranı bu sırada açılmadı. Cevaplar yönetici listesinde görünmediği için puan tek tek karşılaştırılmadı.
- **7. adım tamam · 27 Aralık 2026.** Kullanıcı gerçek telefonda dört noktanın da sorunsuz olduğunu bildirdi: sayfa büyümedi, ilk harf küçük kaldı, yenileme sonrası cevaplar ve süre doğruydu, puan hemen göründü. Telefon modeli belirtilmedi.
- **8. adım beklemede · 27 Aralık 2026.** Kullanıcı şimdilik pilota kimsenin alınmamasına, okul öğrencilerinin okulda kalmasına karar verdi.
- **8. adıma geçilirse.** Katılımcıları kullanıcı seçer, her hak ayrıca onaylanır. Yayın sonrası boş ekran düzeltmesi canlıda. Web için önceki sürüm `342ab6b`. Canlı 58 dosya bu sürümün derlemesiyle aynı.

## Sıra

1. **Yayın öncesi.** Çalışma ağacı temiz, `npm test` ve `npm run build` başarılı. Web'in hâlâ `79e90f1`, işlev listesinin beklenen halde olduğu yeniden doğrulanır. Farklıysa dur.
2. **Pilot kapalı mı.** Firestore'da `selfStudySettings/readingPilot` belgesi yok veya `enabled` değeri `false`.
3. **İşlev önce.** Web önce yayınlanırsa bütün bireysel öğrenciler panelde bağlantı uyarısı görür.

   ```bash
   firebase deploy --project maxima-tracker --only functions:selfStudyReading
   ```

4. **Web.** Onaylanan kayıt `main` dalına gönderilir. Vercel üretim yayınını başlatır. READY durumu ve kayıt kimliği kontrol edilir.
5. **Pilot kapalıyken kontrol.** Okul deneme hesabıyla bir Reading ödevi açılır, cevaplanır, teslim edilir, öğretmen sonucu görür. Bireysel hesap eski bilgilendirme ekranını görür. Biri başarısızsa web geri alınır.
6. **İçerik ve haklar.** Seçilen sınavlar ana kütüphaneye alınır, ücretsiz pakete eklenir, paket etkinleştirilir. Hak yalnızca seçilen öğrencilere elle tanımlanır.
7. **Kendi deneme hesabı.** `selfStudySettings/readingPilot` belgesine `enabled: true` ve `masterIds` listesine sınav kimlikleri yazılır. Önce yalnızca deneme hesabında hak varken gerçek telefonda bir sınav baştan sona çözülür.
8. **Katılımcılar.** Diğer öğrencilerin hakkı tanımlanır.

## İzleme ve durma koşulları

İlk gün her sınavdan sonra, sonra günde bir kez bakılır: `selfStudyReading` hata oranı ve süresi, kapanmamış denemeler, öğrenci bildirimleri, okul Reading teslimleri.

Hesaplar arası veri karışması, onaylanmış cevap kaybı, çift hak kullanımı veya okul Reading hatasında pilot hemen kapatılır.

## Geri dönüş

| Durum | Yapılacak | Devam eden sınavlar |
|---|---|---|
| Bireysel sorun | `readingPilot.enabled` değerini `false` yap. Yayın gerekmez. | Bitirilebilir. |
| Erişim ihlali | Pilotu kapat, etkilenen hesabı arşivle. İşlev her çağrıda hesabı denetler. | O hesapta durur. |
| Okul Reading ekranı bozuldu | Vercel'de `79e90f1` dağıtımını yeniden üretime al. Ardından `main` için geri alma kaydı oluştur, yoksa sonraki gönderim hatayı geri getirir. | Bireysel ekran kaybolur, süre işler. Etkilenenlere iade yapılır. |
| İşlev hatası | Pilotu kapat. `selfStudyReading` silinmez, silinirse süren sınav kaydedilemez. Düzeltilmiş kayıt yeniden yayınlanır. | Cevaplar cihazda ve son kayıtta kalır. |

Denemeler, sonuçlar ve okul verileri hiçbir geri dönüşte silinmez.

## İade ve pilot anahtarı

- Teknik iade, Self-Study Manager panelindeki **Reading attempts** sekmesinden gerekçe yazılarak yapılır. Öğrenci sınavı baştan alır. İade geri alınamaz. Aynı iadeyi tekrar göndermek ikinci hak vermez. Hak kayıtları konsoldan elle değiştirilmez.
- Pilot anahtarının ekranı yok. `selfStudySettings/readingPilot` Firebase konsolundan değiştirilir.

## Hazırlıkta ölçülenler

Sonuçlar [test durumunda](TEST_STATUS.md) B6 hazırlığı başlığında. Emülatör süreleri canlı performansı göstermez. Gerçek telefon denemesi 7. adımda yapılır.

## Deneme sınavı işlevi · 28 Aralık 2026

- **Canlı kaynak bulundu.** `submitMockSecure` ve aynı gruptaki 11 işlev, 27 Aralık 09.08'de `work/firebase-release` klasöründen yüklendi. Yayın günlüğündeki 12 işlev ve saat canlıyla aynı. Klasördeki kod `79df4bc` kaydıyla dosya dosya aynı. Tek fazlalık, iki `MAXIMA_AI_WRITING_*` ayarını taşıyan `functions/.env.maxima-tracker` dosyası; ikisi de canlıda `true`. Canlı imza ayrıca hesapla yeniden üretilemedi.
- **Fark.** Deneme sınavı yolunda yalnızca İ/ı kuralı değişiyor.
- **Yayın yolu.** `854ae3e` kaydındaki `functions` temiz bir klasöre çıkarılır, aynı ayar dosyası eklenir, yalnızca `submitMockSecure` yayınlanır. Bu yol canlıya dokunmadan prova edildi. Yayından sonra iki ayarın `true` kaldığı ve diğer 99 işlevin değişmediği doğrulanır.
- **Geri dönüş.** Aynı yöntemle `79df4bc`.
- **Durum.** Kullanıcı onayıyla `e36a638` kaydından yayınlandı (28 Aralık 2026, 00.19). İki Writing ayarı `true` kaldı, diğer 99 işlev değişmedi, hepsi çalışır durumda. Oturumsuz çağrı reddedildi. Yeni sürümle canlıda henüz deneme sınavı teslim edilmedi. Günlük work dizininde b6-deploy-submitMockSecure.log.

## İnceleme düzeltmelerinin yayını · 28 Aralık 2026

- Kullanıcı onayıyla `61fd8e0` kaydından önce yalnızca `selfStudyReading`, sonra web yayınlandı. Diğer 99 işlev değişmedi, hepsi çalışır durumda. Oturumsuz çağrı reddedildi.
- Canlı web'in ana sayfası ve 59 dosyası bu kaydın derlemesiyle aynı.
- Geri dönüş: web için Vercel'de `854ae3e`, işlev için `342ab6b`.
- Bu sürümle canlıda henüz sınav teslim edilmedi. Padel sınavı yeni içerik denetiminden geçirilmedi.

## Padel'de ek cevaplar · 28 Aralık 2026

- Kullanıcı isteğiyle bireysel kopyada 5. soruya "35,000,000", 6. soruya "the plants" kabul edilen cevap olarak eklendi. Bunun için `b8385e4` sürümünden `selfStudyReading` ve web yayınlandı. Pilot ayarı, haklar ve okuldaki asıl sınav değişmedi.
- Aynı iki yazılış okuldaki asıl sınava da eklendi. "35,000,000" için kullanıcı onayıyla `b8385e4` sürümünden `submitReadingSecure` ve `submitMockSecure` yayınlandı. Web, pilot ayarı ve diğer 98 işlev değişmedi.
