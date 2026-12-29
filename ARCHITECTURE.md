# Maxima Individual · Teknik kararlar

## Mevcut sistem

React ve Vite istemcisi, Firebase Auth, Firestore, Storage ve Cloud Functions kullanır. Web uygulaması Vercel'de çalışır. Kurumsal sürüm referansı `79e90f1`. İlk inceleme için harita aşağıda.

| Alan | Başlangıç dosyası | Korunacak davranış |
|---|---|---|
| Rotalar | `src/App.jsx` | Eski bireysel pratik bağlantısı öğrenci paneline döner. Bireysel Reading `/self-study/reading` altındadır. |
| Bireysel hesap | `src/pages/SelfStudyDashboard.jsx` | Profil ve hesap türü denetlenir. |
| Kurumsal Reading | `src/pages/DoReading.jsx` | Mevcut öğrenci, ödev, sonuç ve gezinme davranışı korunur. |
| Paket ve içerikler | `functions/lib/selfStudyPackages.js` | Bireysel pratik ve teslim kapalıdır. Satın alma etkin değildir. |
| Sunucu | `functions/index.js` | Bireysel hesap kurumsal ödev teslim edemez. |
| Veri erişimi | `firestore.rules`, `storage.rules` | Okul içeriği ve kullanıcı verileri ayrıdır. |

## B2 · Reading erişimi

- [selfStudyAccess.js](functions/lib/selfStudyAccess.js) içindeki requirePilotReading, çağıranın kimliğini yalnızca doğrulanmış oturumdan alır. B3 başlangıç işlemi aynı Firestore işlemi içinde, yazmadan önce bunu çağırmalı. Bu yardımcı dışarıdan çağrılamaz. Yalnızca sunucuda kullanılacak cevap anahtarlı kaynağı döndürür. İstemciye ham kaynağı gönderme.
- Katalog görünürlüğü, ücretsiz örnekler ve genel ücretsiz paketler tek başına pilot hakkı vermez. Öğrenciye yönetici tarafından tanımlanmış geçerli hak, aktif ücretsiz paket ve o pakette bulunan bağımsız Reading kopyası birlikte gerekir. Mevcut kütüphane kopyalarının kullanılabilir durumu `draft`. Kopyayı yönetici pakete ekleyerek erişime açar. Okul koleksiyonuna geri dönüş yok.
- [selfStudyContent.js](functions/lib/selfStudyContent.js) içindeki publicReading öğrenci görünümünü üretir. gradeIndividualReading kurumsal puanlama seçeneğini kullanır. İki seçimli soruların anahtarları farklı iki geçerli seçeneğe karşılık gelmeli.
- [selfStudyPackages.js](functions/lib/selfStudyPackages.js) içindeki eski etkinlik ve teslim çağrıları kapalı kalıyor. B3 için yeni denemeler yalnızca bireysel alanda tutulacak. İlk erişim koşulunu devam eden denemenin her kaydında yeniden uygulamak paket süresi biten öğrencinin teslimini engeller. B3'te devam yetkisini ayrıca denetle.

## B3 · Reading denemesi

- [selfStudyExam.js](functions/lib/selfStudyExam.js) Reading, Listening ve Vocabulary için tek çağrıda hazırlık, başlatma, devam, devir, kayıt, teslim ve iade işlemlerini yürütür. Hak kullanımı `selfStudyReadingSlots`, deneme `selfStudyAttempts`, cevap anahtarlı içerik kopyası `selfStudyReadingSources` içinde. Üçü de istemciye kapalı. Yeni başlangıç için `selfStudySettings/readingPilot` açık olmalı ve içeriği listelemeli.
- `writerEpoch` hangi sekmenin yazdığını, `revision` kayıt sırasını belirler. Süre sunucuda tutulur. Süre dolunca son onaylı kayıt puanlanır. Kapanış sonraki çağrıda yapılır, zamanlanmış görev yok.
- [selfStudySession.js](src/services/selfStudySession.js) her sekme ve deneme için onay bekleyen cevapları cihazda saklar. Eski taslağı başka sekmenin cevaplarının üstüne kendiliğinden yazmaz.

## B4 · Ortak ekran

- [ReadingExam.jsx](src/components/reading/ReadingExam.jsx) soru görünümü, gezinme, vurgulama ve sonuç incelemesidir. Firebase'i içe aktarmaz, kendisi yüklemez, kaydetmez ve teslim etmez. [DoReading.jsx](src/pages/DoReading.jsx) okul erişimini, taslağını, sayacını ve teslimini yönetir. [DoSelfStudyReading.jsx](src/pages/DoSelfStudyReading.jsx) bireysel denemeyi [useSelfStudyAttempt.js](src/hooks/useSelfStudyAttempt.js) ile bağlar.
- Sunucudaki `list` işlemi başlatılabilir sınavları ve geçmişi verir. Deneme açmaz, kapatmaz, hak kullanmaz. Soru metni, taslak veya cevap döndürmez. Uygunluk kuralı başlangıç işlemiyle ortaktır (pilotReadingAllowed).
- Yönetici için `attempts` işlemi son 200 denemeyi ad, e-posta, süre, puan ve iade gerekçesiyle verir. Cevap, not veya soru metni döndürmez. Liste ve iade [SelfStudyAttempts.jsx](src/components/selfStudy/SelfStudyAttempts.jsx) içinde.
- Cevap anahtarı yalnızca `submitted` denemeyle döner. Etkin veya iade edilmiş denemede dönmez.
- Ekranın gösteremeyeceği içerik (eksik başlık, şık, sütun veya satır) başlangıçta reddedilir. Bu denetim süren denemenin devamına ve puanlanmasına uygulanmaz.
- Sekme kimliği [readingWriter.js](src/services/readingWriter.js) içinde. Yenilemede korunur, çoğaltılan sekme Web Locks sayesinde yeni kimlik alır.
- Onay bekleyen cevapların cihaz yedeği hesap, deneme ve sekme kimliğiyle ayrılır. Yeni sekme yalnızca açık olmayan bir sekmenin yedeğini devralır.
- Cevap alanları sunucu bitişinden 2 saniye önce kilitlenir ve bekleyen kayıt gönderilir. Başarısız kayıt artan aralıklarla yeniden denenir, erişim reddi denenmez.

## Pilot için tasarım kararları

- Tek Reading görünümü iki veri kaynağıyla çalışacak. Sunucu hesap türünü ve içerik hakkını belirleyecek. Bireysel içerik yalnızca açıkça seçilen katalogdan gelecek.
- Hesap, kapsam, içerik ve deneme kimlikleri her taslağı ayıracak. Kurumsal sonuçlar taşınmayacak. Aynı sınava eşzamanlı istekler tek etkin deneme açacak. Sunucu süreyi, düzenleme yetkisini ve kayıt sırasını denetleyecek.
- Hazırlıkta hak tüketilmeyecek. Başlatma ve hak kullanımı birlikte kaydedilecek. Tekrar teslim aynı sonucu döndürecek. Sunucuya ulaşmayan cevapların durumu öğrenciye gösterilecek.
- Normal pilot kapanışında yeni denemeler engellenecek, devam eden denemeler tamamlanabilecek. Erişim ihlalinde güvenliği öncele ve etkilenen işlemi durdur.
- Ayrıntılar ve kabul koşulları [uygulama planında](PROJECT_PLAN.md). B1 doğrulaması ve kalan farklar [Reading envanterinde](B1_READING.md). Planlanmış özellikleri çalışıyor olarak raporlama.

## Bireysel Listening ve Vocabulary (B7.1)

- Üç modül aynı sunucu motorunu kullanır: `selfStudyReading`, `selfStudyListening`, `selfStudyVocabulary`. Modül farkları [selfStudyContent.js](functions/lib/selfStudyContent.js) içindeki `EXAMS` tablosunda. Denemeler aynı koleksiyonlarda, hesap silme onları da kapsar. Her modülün ayrı pilot belgesi var: `selfStudySettings/listeningPilot` ve `vocabularyPilot`. Belge yoksa yeni başlangıç kapalıdır.
- Ses ve haritalar [selfStudyListeningMedia](functions/lib/selfStudyListening.js) ile parça parça verilir. Her parçada hesap, deneme ve süre yeniden denetlenir. Tarayıcı dosya yolu görmez. Başlatmada dosyalardan biri eksik ya da uygunsuzsa hak harcanmaz.
- [ListeningExam.jsx](src/components/listening/ListeningExam.jsx) ve [VocabularyExam.jsx](src/components/vocabulary/VocabularyExam.jsx) okul ve bireysel sayfaların ortak ekranıdır. Yükleme, taslak, süre ve teslim sayfalarda kalır.
- [audioPosition.js](src/services/audioPosition.js) yalnızca bireysel Listening'de sesin saniyesini sekmede saklar, teslimde siler. Kendiliğinden çalmaz.
- İçe aktarma dosyaları özel kopyalar. Okulun özel kasasındaki ses için `importMaximaToMasterContent` işlevinde `MAXIMA_PRIVATE_MEDIA_BUCKET` ayarı ve kasa okuma yetkisi gerekir. İkisi de canlıda yok, bu yüzden böyle bir aktarım hiçbir şey kopyalamadan durur.

## Bireysel Writing (B7.2)

- `selfStudyWriting` aynı sunucu motorunu kullanır. Teslimde puan yok, yalnızca kelime sayısı yazılır.
- [selfStudyWritingFeedback](functions/lib/selfStudyWriting.js) teslim edilmiş denemeye bir yapay zekâ raporu ekler. İstek gönderilmeden önce işlem içinde sayılır. Rapor deneme belgesinde `evaluation` alanında, bu yüzden hesap silme onu da kapsar. Okulun değerlendirme koleksiyonlarını ve kredilerini kullanmaz.
- [WritingExam.jsx](src/components/writing/WritingExam.jsx) ve [WritingResult.jsx](src/components/writing/WritingResult.jsx) okul ve bireysel sayfaların ortak ekranıdır. Yükleme, taslak, süre ve teslim sayfalarda kalır.

## Bireysel Speaking (B9)

- [selfStudySpeaking.js](functions/lib/selfStudySpeaking.js) hazırlık, başlatma, liste ve iadeyi ortak motora verir. Cevap akışı kendisinindir, çünkü sınavın tek bir bitiş zamanı yok: `deadlineMs` alanı yazılmaz, her sorunun kendi saati sunucuda tutulur. Aynı soruyu yeniden istemek aynı saati döndürür. Son cevap aynı işlemde sınavı teslim eder.
- Ses `speaking-private/__individual__/{uid}/{deneme}/` altında, istemci kurallarına ve indirme bağlantılarına kapalı. Dosya işlemden önce yüklenir. İşlem reddedilirse (iade, kilitli hesap, başka sekme) yeni dosya silinir.
- [selfStudySpeakingAdapter.js](src/services/selfStudySpeakingAdapter.js) okulun ekranını bireysel denemeye bağlar ve ekran kapandıktan sonra yeni soru veya teslim başlatmaz.
- Sahiplik diğer modüllerle aynı: `writerId` sekmeyi, `writerEpoch` devralma sayısını tutar. Yazan her istek ikisini de gönderir. Sayfanın geride kaldığı durumlar `details.reason: 'changed'` ile döner, bağdaştırıcı denemeyi yeniden okuyup sayfaya çizdirir.
- Okulun Speaking hizmeti, kuralları ve kayıtları değişmedi. Ortak kullanılan yalnızca soru ve ses doğrulaması ([policy.js](functions/lib/speaking/policy.js)).
