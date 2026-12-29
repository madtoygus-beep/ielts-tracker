# Maxima Individual · Buradan devam et

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Son tamamlanan adım** — B9.1: bireysel Speaking, sekme ve cihaz sahipliğinde Reading ve Writing ile eşitlendi, **yerelde, yayınlanmadı**. B9 (`0c84269`) yayınını Codex ayrı kopyadan yürütüyor. Ondan önce B8 (son saniyeler) ve kapanan yapay zekâ modelinin onarımı canlıya alındı.

**Kullanıcı kararı · 27 Aralık 2026** — Şimdilik pilota kimse alınmayacak, okul öğrencileri okul tarafında kalacak. 8. adım (katılımcılar) bekliyor. Yeni hak tanımlama.

**Sıradaki iş** — B9.1 için Codex'in kontrolü ve yayın kararı. Speaking pilotu B9.1 yayınlanmadan açılmamalı. Pilot ve haklar ayrı kararlar. Bütün yeni modüllerin pilotu ve bireysel yapay zekâ anahtarı kapalı. Pilota katılımcı alma kararı kullanıcının.

## Canlı durum

| Parça | Sürüm | Önceki sürüm |
|---|---|---|
| Web (`main`) | `f14550d` | `7d34401` (aynı web dosyaları), öncesi `28708c2` |
| `selfStudyWritingFeedback` | `f14550d` | `28708c2` |
| `evaluateMyAiWriting`, `autoEvaluateSponsoredWriting`, `autoEvaluateSponsoredMockWriting` | `f14550d` | Kapanan modeli kullanan sürüm, geri dönülmez |
| `selfStudyWriting` | `28708c2` | Yeni işlev |
| `submitReadingSecure` | `b8385e4` | `342ab6b` |
| `submitListeningSecure` | `342ab6b` | `2771159` |
| `selfStudyReading` | `a161fe7` | `b8385e4` |
| `selfStudyListening`, `selfStudyListeningMedia`, `selfStudyVocabulary` | `a161fe7` | Yeni işlevler |
| `importMaximaToMasterContent`, `listMaximaSourceContent` | `a161fe7` | Kaynağı kayda eşleştirilmedi, en yakın `b8385e4` |
| `submitMockSecure` | `b8385e4` | `e36a638`, iki `MAXIMA_AI_WRITING_*` ayarıyla |
| `permanentlyDeleteManagedUser`, `getManagedUserDeletionPreview` | `f78f6b6` | `79df4bc`, iki `MAXIMA_AI_WRITING_*` ayarıyla |
| `restoreManagedUser` | `f78f6b6` | 24 Ekim 2026 yayını, en yakın kayıt `b9a1d6a` |
| Diğer 88 işlev | Karışık, bir kısmının kaynağı bilinmiyor | Toplu işlev yayını yapma |

- Pilot anahtarı açık, izinli tek sınav Padel. Hak yalnızca deneme hesabında ve kullanıldı, yani şu an yeni sınav başlatabilecek kimse yok. Ödeme kapalı.
- Kapatmak için Firebase konsolunda `selfStudySettings/readingPilot` belgesinin `enabled` değeri `false` yapılır.
- Pilot hesapları kalıcı silinmez, gerekirse arşivlenir. Bireysel hesapta kalıcı silme artık canlıda çalışır ve geri alınamaz. Okul hesaplarında durdurulmuş.

## Codex incelemesi · 28 Aralık 2026

Kapsam `cc0fbf0..854ae3e`. Sekiz bulgu ve iki risk geldi, hepsi kodda doğrulandı. Tek hak, çift iade, sekme sürümü, pilotu kapatma, İ/ı kuralı ve boş ekran korumasında sorun bulunmadı.

- **Düzeltildi:** uygulama içinde sayfadan çıkınca kaydedilmemiş son cevap, geç yanıtla geri alınan süre, eksik içerikte harcanan hak, salt okunur sekmede görünmeyen cihaz cevapları, yetki kalkınca ekranda kalan yönetici listesi, sessizce kesilen uzun not, deneme sınavı incelemesinde kabul edilen diğer cevaplar, öğretmen analizinde kısa cevap ve iki şıklı soru sayımı.
- **Bilerek değişmedi:** süre sonundaki 2,5 saniyelik pay (Codex de katıldı). Eski 18.000 karakter üstü not yedeği dönüştürülmüyor, böyle bir kayıt yok.
- Bireysel içerik denetimi `matchingInformation` cevabını puanlayıcıyla aynı biçimde, birebir karşılaştırır.

## B9.1 Speaking eşitlemesi · yerelde, yayınlanmadı

- **Tek sekme cevaplar.** Deneme, başlatan sekmeye bağlı (`writerId`, `writerEpoch`, Reading ile aynı kimlik). İkinci sekme veya cihaz yalnızca durumu görür ve onay sorusuyla "Continue here" diyerek devralır. Sunucu eski sahibin `begin` ve `answer` isteğini reddeder. Yenileme sahipliği korur.
- **Süre değişmez.** Devralma çalışan sorunun saatini uzatmaz. Eski cihazdaki kayıt orada kalır. Öğrenci süre içinde o cihaza dönerse gönderilebilir.
- **Yarış:** yükleme sürerken sınav taşınırsa cevap reddedilir ve ses dosyası silinir. Dosya adında devralma sayısı var, böylece reddedilen istek geçerli olanın dosyasını silemez.
- **Açık sayfa öğrenir.** Sınavı tutan sayfa 15 saniyede bir ve öne gelince denetler. Taşınma, iade veya teslimde doğru ekran açılır, kayıt ekranında takılmaz. Sunucu bu durumları `details.reason: 'changed'` ile bildirir.
- **Cihazdaki ses:** deneme başka yerde kapanmışsa, öğrenci panelini veya denemeyi açınca bu cihazdaki kopyalar silinir.
- **Yönetici ve öğrenci listesi** devam eden denemede "2 of 3 questions finished" gösterir.
- **Ortak Speaking ekranında dört düzeltme, okulda da geçerli:** (1) "Recovered a recording" yazısı sonraki soruya taşınmaz. (2) Kurtarma ekranında sorunun saati işler, "Continue without audio" süre dolunca açılır. (3) Ses kurtarılamazsa sınav mikrofon denemesine düşüp takılmaz. (4) Cevap kaydedilip sonraki soru bağlantı yüzünden açılmazsa "Retry" soruyu açar, boş cevap göndermeye çalışmaz. Okulun sunucu kodu, süreleri ve kayıtları değişmedi.
- **Bilerek farklı kalan:** Speaking'in genel bitiş saati yok, bu yüzden yarım bırakılan deneme kendiliğinden kapanmaz. Okuldaki Mock Speaking gibi, süre soru başınadır.

**Yayın sırası:** önce `selfStudySpeaking`, sonra web. `selfStudyReading`, `selfStudyListening`, `selfStudyVocabulary` ve `selfStudyWriting` ortak dosyayı paylaşıyor ama davranışları aynı, yayınları gerekmez. `0c84269` web'i yeni işlevle Speaking açamaz, bu yüzden ikisi pilot kapalıyken birlikte yayınlanmalı. `0c84269` ile başlamış bir deneme olsa bile yeni sürümde devralınarak sürdürülür.

## B9 bireysel Speaking · `0c84269`

- Okulun gerçek `SpeakingSession` ekranı, bireysel bir bağdaştırıcıyla. Okul ekranında değişen tek şey, bireyselde öğretmenden söz eden iki metnin gizlenmesi (`teacherReview`, varsayılan okul metni).
- Tek hak, liste ve iade ortak akıştan. Sorunun saati, cevap kaydı ve teslim [selfStudySpeaking.js](functions/lib/selfStudySpeaking.js) içinde. Süre kuralları okulun Mock Speaking'iyle aynı. Yapay zekâ ve band yok, okulun Speaking kayıtlarına yazılmaz.
- Teslimden sonra öğrenci kendi kayıtlarını dinler. Bağlantı verilmez, ses yetki denetiminden geçen işlevle gelir. Yönetici yalnızca "3 of 3 answers recorded" görür, sesi açamaz.
- **Codex'in bulgusu düzeltildi:** cevap kaydedilirken öğrenci çıkarsa yeni sorunun süresi veya teslim başlamaz. Kaydedilemeyen ses cihazda kalır, dönünce bir kez gönderilir. Engel yalnızca bireysel bağdaştırıcıda, okul akışı aynı.
- **Hesap silme:** bireysel öğrencinin kendi ses klasörü de silinir. Okula ait dosya varsa eskisi gibi hiçbir şey silinmez.
- **İçerik:** öğretmenlerin Speaking setlerinde paylaşım işareti yok, bu yüzden kütüphaneye alınmazlar. Yalnızca okulda paylaşılmış bir Mock'un Speaking bölümü kopyalanır.
- **İade edilen denemede** daha önce kaydedilmiş sesler silinmez ama kimse dinleyemez. Hesap silinince onlar da silinir. Yarıda kalan yükleme iz bırakmaz.

**Yayınlanırsa hedefler:** `selfStudySpeaking` (yeni), `importMaximaToMasterContent`, `listMaximaSourceContent`, `getSelfStudyMasterPreview`, `listSelfStudyPackages`, `saveSelfStudyPackage`, `getSelfStudyCatalog`, `getSelfStudyActivity`, `permanentlyDeleteManagedUser`, `getManagedUserDeletionPreview` (ikisi mevcut Writing ayarlarıyla), sonra web. Silme işlevleri pilot açılmadan önce yayınlanmalı, yoksa ses kaydı olan hesap silinemez. Pilot `selfStudySettings/speakingPilot`, belge yoksa kapalı.

**Denenmeyenler:** gerçek mikrofon, telefon, Safari, canlı ortam.

## Writing değerlendirmesi · 29 Aralık 2026

- **Model onarımı canlıda (`f14550d`).** `gpt-5-mini` sağlayıcı tarafından kapatılmıştı, yeni raporlar 404 alıyordu. Yerine `gpt-6.1-terra`, düşük akıl yürütme. Yönerge, şema, kredi ve sınırlar aynı. Codex yayınladı ve doğruladı: önce `selfStudyWritingFeedback`, sonra üç okul işlevi. 105 işlev etkin, diğer 101 aynı.
- **Yeni ölçüt adayı reddedildi, yayınlanmayacak.** Yerel dal `individual/writing-rubric-candidate`, kayıt `9c09d5f`. Birleştirme veya gönderme. Codex'in altı örnekteki ölçümü: ortalama mutlak fark 0,92 → 0,75, işaretli fark −0,75 → −0,25, yarım band içinde 3 → 4, en büyük fark 2,5 → 1,5. Önceden belirlenen ≤0,65 hedefi tutmadı, düşük iki tam eşleşme +0,5 oldu. Ayrıca "asks" kelimesi sızıntı testiyle çakışıyor.
- Yani "bazen az veriyor" hissinin ölçülen bir karşılığı var, ama puanlama yönergesi değişmedi. Yeni deneme daha çok örnek ve ayrı onay ister.
- Codex'in ücretli denemeleri bitti: 16 istek, 15 rapor, bir eski model 404'ü, 0,119307 USD. Gerçek öğrenci metni kullanılmadı, örnekler depo dışında.

## B8 son saniyeler · yayınlandı (`7d34401`)

Süreli sayfalardaki tarayıcı onay ve uyarı pencereleri sayfa içi soruya çevrildi, bu yüzden saat ve otomatik kayıt durmuyor. Süre bitince açık soru kapanıyor, tek teslim yapılıyor. Okul ve bireysel bütün süreli modüller. Codex canlı web dosyalarını doğruladı.

## B7.2 bireysel Writing · yayınlandı, pilot kapalı

Kullanıcı 29 Aralık 2026'da Codex ile birlikte istedi, sonra "Codex kontrol etsin, sorun çıkmazsa yayınla" dedi.

- Okulla aynı Writing ekranı, Reading ile aynı tek hak, sunucu süresi, taslak, kurtarma ve iade. Pilot belgesi `selfStudySettings/writingPilot`, yoksa kapalı.
- Bireysel öğrencinin öğretmeni yok. Teslimden sonra öğrenci isterse bir yapay zekâ raporu alır, kendiliğinden istenmez. Okulun kredi, kota ve öğretmen akışına dokunulmaz.
- **Maliyet sınırı:** ayrı anahtar `selfStudySettings/writingAi` (`enabled`, `monthlyLimit`), yoksa kapalı. Kodda aylık en çok 60 istek ve deneme başına en çok 2 istek (ikincisi yalnızca ilki başarısızsa). 21 kelimeden kısa metin için istek yapılmaz. Sayaç `selfStudyAiUsage/writing_YYYY-AA`, istek gönderilmeden önce artar.

**Codex'in ilk incelemesi (yedi bulgu)**

- Düzeltildi: geçerli raporun kaydı geçici hatada yeniden deneniyor ve başarısız sayılmıyor; teslim onayı sayfa içinde, süre ve otomatik kayıt durmuyor; cihazdaki farklı metin gösterilirken rapor bölümü gizli; teslim sürerken Exit kapalı; iade veya kapanan hesapta rapor sorgusu duruyor.
- Bilerek değişmedi: iade edilen denemede sunucu öğrenciye kendi eski metnini hâlâ verir (bütün modüllerde aynı, başkasının metni değil). Görselin imzası ve boyutu denetleniyor, gerçekten açıldığı denetlenmiyor. **Writing pilotu açılmadan önce seçilen sınavın görseli gözle kontrol edilmeli.**
- Okul akışı, tek hak, eşzamanlı başlangıç, çift iade ve başka öğrencinin verisine erişimde sorun bulmadı.
- Diğer modüllerdeki tarayıcı onay penceresi sorunu B8'de düzeltildi.

**Codex'in ikinci incelemesi:** yayın engeli yok. İki küçük not açık kaldı, ikisi de zararsız: yetki hatasından sonra geç gelen eski bir yanıt rapor sorgusunu yeniden başlatabilir (ücretli istek değil), cihazdaki kaydedilmemiş metin gösterilirken "Your text is saved" yazısı kalıyor.

**Yayın:** önce adıyla iki yeni işlev, sonra web (`main`, force olmadan). Diğer 103 işlev önce ve sonra aynı, toplam 105 işlev çalışır durumda, iki yeni işlev oturumsuz çağrıya 401 veriyor. Canlı ana sayfa ve 66 dosya `28708c2` derlemesiyle aynı. Yönetici panelinde dört deneme listesi hatasız açıldı. Dağıtım aracı, işlevlerin ortak hizmet hesabına `MAXIMA_OPENAI_API_KEY` okuma yetkisini yazdı. Günlük work dizininde b7-deploy-writing-28708c2.log.

**Geri dönüş:** web `a161fe7` sürümüne. Yeni iki işlev kalabilir, ayar belgeleri olmadan sınav başlatmaz ve yapay zekâ isteği göndermez.

**Açmak için (ayrı kararlar):** Writing sınavının kopyası ve hakkı, `writingPilot` belgesi, sonra istenirse `writingAi` belgesi.

**Denenmeyenler:** gerçek yapay zekâ yanıtı (testlerde ve demoda sahte yanıt), canlıda bireysel Writing teslimi, `28708c2` ile canlı okul Writing teslimi, gerçek telefon, Safari.

## B7.1 yayını · 29 Aralık 2026

- Codex canlıda Firebase envanterini, Vercel sürümünü ve yönetici panelindeki üç deneme listesini bağımsız doğruladı. Reading kaydı korundu. Listening ve Vocabulary listeleri boş açıldı. Deneme teslimleri ve teknik iade yalnızca yerel ortamda sınandı.
- Hedef yalnızca altı bireysel işlevdi, sonra web `main` üzerinden force olmadan gönderildi. Diğer 97 işlev önce ve sonra aynı, toplam 103 işlev çalışır durumda, altı işlev oturumsuz çağrıya 401 veriyor. Canlı ana sayfa ve 64 dosya `a161fe7` derlemesiyle aynı.
- Okul işlevleri, kurallar, IAM, ortam ayarları, kullanıcı verisi, haklar, pilot ve Writing ayarları değişmedi. Günlük work dizininde b7-deploy-functions-a161fe7.log, yedek outputs içinde Maxima-B7-a161fe7.bundle.
- **Okul kasasından ses aktarımı kapalı.** Açmak için yalnızca `importMaximaToMasterContent` işlevine `MAXIMA_PRIVATE_MEDIA_BUCKET` ayarı ve o işlevin hesabına kasada okuma yetkisi gerekir. Ayrı onay ister. Sesli Mock hiç aktarılmaz.
- Geri dönüş: önce web, sonra `selfStudyReading` ve iki içerik işlevi `b8385e4` sürümüne. Yeni üç işlev kalabilir, pilot belgeleri olmadan başlangıç vermez. Padel listesi uyarısı aşağıda geçerli.
- **Denenmeyenler:** canlıda bireysel Listening veya Vocabulary teslimi, `a161fe7` ile canlı okul teslimi, telefonda Listening ve Vocabulary (ses konumu dahil).

## Açık işler

- **Deneme sınavı puanlaması.** Canlıda düzeltildi. Yeni sürümle canlıda henüz bir deneme sınavı teslim edilmedi. Eski puanlar değişmez, eski bir "İnsects" cevabı incelemede "Correct" görünürken puanı eski kalabilir.
- **Bireysel hesap silme canlıda.** `permanentlyDeleteManagedUser` artık yalnızca bireysel öğrenci (`role: student`, `accountType: individual`, `schoolId: __individual__`) için ayrı bir yola giriyor: `permanentlyDeleteSelfStudyLearner`.
  - Önce profil işlem içinde kilitleniyor, silinecekler sonra listeleniyor. Araya giren sınav başlatma ya listeye giriyor ya reddediliyor.
  - Okul belgelerine hiç yazmıyor. Hesapta okul kaydı, sınıf, öğretmen, mesaj, materyal, Mock erişimi veya kullanıcıya ait herhangi bir Storage dosyası varsa silmeden reddediyor.
  - Profil en son siliniyor. Yarıda kesilirse hesap kilitli kalıyor ve silme tekrarlanabiliyor. `restoreManagedUser` bireysel hesapta kilidi transaction içinde okuyor: başlamış silmeyi geri alamıyor, silinmiş profili yeniden oluşturamıyor.
  - Okul öğrencisi ve öğretmen için [G1 koruması](functions/lib/p0bG1AuthorityLease.js) aynı kaldı, kalıcı silme onlarda hâlâ durdurulmuş. Koruma dosyası ve STEP837 testi değişmedi.
  - Yayın: 28 Aralık 2026, 16.19 ve 16.21, kullanıcı onayıyla `f78f6b6` kaydından. Önce `restoreManagedUser` (ayar dosyası olmadan), sonra iki silme işlevi (Writing ayarlarıyla). İki `MAXIMA_AI_WRITING_*` ayarı `true` kaldı, diğer 97 işlev değişmedi, hepsi çalışır durumda, oturumsuz çağrılar 401. Günlükler work dizininde b6-deploy-restoreManagedUser.log ve b6-deploy-deletion.log.
  - **Canlıda bireysel silme artık gerçek ve geri alınamaz.** Canlıda henüz hiç hesap silinmedi veya geri yüklenmedi.
  - Yayından önce tek okulun `classWriteGate` belgesi salt okunur doğrulandı: açık, sürümü ve şeması uyumlu. `restoreManagedUser` için `maxInstances` 20 iken platform varsayılanına döndü, davranışı değiştirmez. Önceki canlı sürümü bir kayda birebir eşleşmedi, geri dönüş kaynağı `b9a1d6a`. İki silme işlevininki `79df4bc` ve Writing ayarları.
  - Bilinen, engel olmayan sınırlar: önizleme okul bağı olan hesabı da sayıyor, asıl silme reddediyor. Cihazda gönderilmemiş cevap taslağı tarayıcıda kalabilir. Silmeyle tam aynı anda yapılan arşivleme içeriksiz bir arşiv kaydı bırakabilir.
- **Padel'de kabul edilen yazılışlar.** Kullanıcı isteğiyle 28 Aralık 2026'da canlıdaki bireysel kopyaya 6. soru için "the plants" eklendi, başka alan değişmedi. Aynı gün okuldaki asıl sınava da (`readings`) aynı iki yazılış eklendi.
  - 5. soruya "35,000,000" da eklendi. Alan metin değil listedir (`["35,000,000"]`), çünkü metin virgülden bölünür ve "35" yazan puan alırdı.
  - **Geri dönüşte sıra önemli:** `selfStudyReading` veya web `b8385e4` öncesine alınacaksa önce Padel'deki bu liste boş metne çevrilmeli. Eski kod listeyi virgülden böler.
  - **Okulda da canlıda.** Kullanıcı onayıyla `b8385e4` sürümünden `submitReadingSecure` ve `submitMockSecure` yayınlandı (28 Aralık 2026, 19.04-19.06), ardından okul kaydının 5. sorusuna `["35,000,000"]` listesi yazıldı. Bu iki işlev `b8385e4` öncesine alınacaksa önce okul kaydındaki liste de boş metne çevrilmeli. Günlükler work dizininde b6-deploy-submitReadingSecure-num.log ve b6-deploy-submitMockSecure-num.log.
  - Öğretmen ekranında bu kutu elle değiştirilirse liste metne döner ve "35" kabul edilir. Kutuya dokunulmadan yapılan kayıt listeyi korur.
- **Denenmeyenler.** Android klavyesi, deneme sınavı ekranı tarayıcıda, canlıda yoğun kullanım, boş ekran koruması Safari'de. Yeni düzeltmelerden öğretmen ekranı, salt okunur sekme düğmesi, yetkisi kalkan yönetici ve Listening sayacı tarayıcıda denenmedi.

**Doğrulama** — [Test durumu](TEST_STATUS.md) içinde son olarak 883/883 otomatik test ve web derlemesi kayıtlı. Deneme hesapları sadece demo projelerinde, canlıdaki bireysel deneme hesabı hariç. Erişim bilgileri ve gerçek soru metinlerini Git'e ekleme.

**Geri dönüş** — Yerel kayıtlar: inceleme düzeltmeleri öncesi `1cb1b2c`, boş ekran öncesi `dcab07c`, telefon düzeltmesi öncesi `b769ecb`, yönetici iadesi öncesi `b28a926`, B6 öncesi `48c6e61`, B5 öncesi `dfbad6c`, B4 öncesi `f57df9f`, B3 öncesi `cc0fbf0`, B2 öncesi `29ac0ad`, B1.1 öncesi `2e5b614`. Ortak ekrandan önceki web sürümü `79e90f1`. Aynı klasördeki yerel `individual/shared` dalında devam et. GitHub'daki ortak dal `0bc265d` kaydında kaldı, güncel çalışma yerelde. Git yedekleri üst dizindeki outputs içinde.

[Devir usulü](PROJECT_STATUS.md) · [Plan](PROJECT_PLAN.md) · [Pilot](B6_PILOT.md) · [Mimari](ARCHITECTURE.md) · [Değişiklikler](CHANGELOG.md)
