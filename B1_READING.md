# B1 · Reading akışı ve yayın öncesi kontroller

**Güncelleme** — Aşağıdaki bulgular B1 anına ait. B1-01, B1.1'de düzeltildi. B1-02, B1-03 ve B1-05, B2'de sunucu tarafında ele alındı. B1-04 deneme ve kurtarma akışı B3 için açık. Güncel kanıtlar [test kaydında](TEST_STATUS.md).

**Karar** — Kurumsal Reading'i olduğu gibi koruyoruz. Bireysel sınavı açmadan önce sunucu izinleri, puanlama ve tek deneme kaydı tamamlanmalı. B1'de uygulama davranışı değiştirilmedi.

27 Aralık 2026 · Başlangıç kaydı `b17c19b` · Dal `individual/shared` · Yalnız yerel çalışma

## B1'de doğrulananlar

| Senaryo | Gözlem |
|---|---|
| Kurumsal öğrenci | Tek soruluk deneme ödevini açtı. Cevap ve not, yerel kayıt tamamlandıktan sonra sayfa yenilemesinde geri geldi. |
| Teslim ve inceleme | Taslak teslimden sonra temizlendi. Yenilenen sayfada aynı cevap ve 1/1 puan göründü. |
| Öğretmen | Students & Classes → deneme öğrencisi → Homework → Reading → Review yolunda 1/1, %100 ve seçilen cevap görüldü. |
| Süre sonu | Altı saniyelik yapay sınavda otomatik teslim çalıştı. |
| Bağlantı hatası | Cevap korundu ve yeniden teslim çalıştı. Sayaç durdu. Aşağıdaki B1-01 kaydı açık. |
| Bireysel öğrenci | Doğrudan pratik bağlantısı bekleme ekranına döndü. Etkinlik ve teslim çağrısı yapılmadı. Sunucunun da reddettiği ayrıca sınandı. |

Chrome ile yerel Auth, Firestore ve Functions emülatörlerinde sahte hesaplar kullanıldı. Yalnızca Firebase bağlantı dosyaları demo projesine yönlendirilmiş test kopyası kullanıldı. Functions emülatörü yerel Node 24 ile çalıştı. Canlı çalışma zamanı Node 22. Bu kontroller seri denemelerdir, yük testi veya çalışan bireysel sınav kanıtı sayılmaz.

## Bağımlılık haritası

| Adım | Kurumsal | Bireysel prototip ve ortaklaştırma sınırı |
|---|---|---|
| Giriş ve rota | [StudentDashboard](src/pages/StudentDashboard.jsx) öğrenciyi /do-reading/:id yoluna gönderir. [App](src/App.jsx) bu yolu [StudentAttemptBoundary](src/components/StudentAttemptBoundary.jsx) ile sarar. | [Login](src/pages/Login.jsx) bireysel hesabı /self-study yoluna gönderir. /self-study/practice/:masterId de buraya döner. [SelfStudyPractice](src/pages/SelfStudyPractice.jsx) bağlı değil. Öğrencinin geri dönüş hedefi hesap türüne göre verilmeli. |
| Erişim | [DoReading](src/pages/DoReading.jsx) profil, öğrenci ve aktif studentAccess belgesini denetler. Mock içinde okunabilen pasaj tek başına ödev sayılmaz. [Sunucu](functions/index.js) requireStudent ve requireAvailableStudentSource ile hesabı, okulu, atamayı, arşivi ve yönetici kilidini kontrol eder. | [selfStudyPackages](functions/lib/selfStudyPackages.js) içindeki requireProfile, validIndividual ve accessForLearner ana kütüphaneyi, örnekleri, aktif paketi veya elle tanımlanan hakkı kullanır. getSelfStudyActivity ve submitSelfStudyPractice duraklatılmıştır. Kurumun requireStudent denetimi gevşetilmemeli. |
| İçerik | Öğrenci studentReadings görünümünü alır. [Kurallar](firestore.rules) özel readings kaynağını ve doğrudan sonuç yazmayı öğrenciye kapatır. [sanitizeReading](functions/lib/grading.js) cevapları ayıklar. | masterContent kaynağından sanitizeReading, prepareSignedMedia ve stripKeys uygulanması planlanmış. Ortak görünüm yalnızca temizlenmiş içeriği almalı. |
| Süre ve taslak | DoReading yerel sayacı timeLimit veya 60 dakikayla başlatır. 300 ms gecikmeli yerel kayıt cevapları, işaretleri, notu ve kalan süreyi tutar. Vurgular ayrı kaydedilir. Anahtarlar öğrenci, içerik, deneme ve [yeniden başlatma sürümü](src/hooks/useAttemptGeneration.js) ile ayrılır. | Prototipte cevaplar bileşen belleğinde. Sunucuya dayalı süre ve taslak kurtarma henüz yok. Bireysel taslaklar için ayrı kapsam, öğrenci ve deneme kimliği gerekir. Okulun eski cihaz kayıtlarının anahtarlarını değiştirmeyin. |
| Tekrar ve teslim | getStudentSubmissionAttemptState açık denemeyi denetler. submitReadingSecure, [attemptRestart](functions/lib/attemptRestart.js) ile eski sürümü reddeder. createImmutableSubmission aynı öğrenci ve ödev için ilk teslimi tek işlemde oluşturur. Yeniden açılan deneme replaceCurrentSubmissionForOpenAttempt yolunu kullanır. | submitSelfStudyPractice her çağrıda selfStudyAttempts koleksiyonuna yeni belge ekleyecek biçimde yazılmış. Tekrarlı Başlat ve Teslim tek sonuç üretmeli. Bireysel yol kurumsal teslim işlevine bağlanmamalı. |
| Puan ve inceleme | gradeReading kurumsal seçeneği kullanır. [studentResultService](src/services/studentResultService.js) getStudentVisibleResults ile özeti ve ayrıntıyı alır. getCompletedObjectiveReview teslimi, tekrar durumunu ve erişimi yeniden doğrular. [TeacherDashboard](src/pages/TeacherDashboard.jsx) Reading sonuçlarını öğrenci ödevleri içinde gösterir. | Sonuç ve attemptId teslim yanıtında dönecek şekilde tasarlanmış. Prototipte kalıcı geçmiş ekranı ve izinli inceleme akışı eksik. Sonuçlar öğretmenin kurumsal listesine karışmamalı. |

## Öncelik sırasıyla açık bulgular

1. **B1-01 · Mevcut kurumsal hata.** İki dakikalık denemede sayaç 02:00'dan 01:58'e ilerledi. Yalnızca ilk submitReadingSecure POST isteğini tarayıcıda kestik. Hata uyarısından sonra ekran ve yerel kayıtta 2,2 saniye arayla iki ölçüm de 01:58 kaldı. Yeniden gönderim 1/1 ile tamamlandı. DoReading.handleSubmit zamanlayıcıyı durduruyor, hata kolu gönderim kilidini kaldırsa da geri sayımı tekrar başlatmıyor. Süre sonu hata ve gecikmiş sunucu onayı da ayrı sınanmalı. Bu bulgu 742 otomatik testin dışında.
2. **B1-02 · Bireysel hesap durumu.** validIndividual, onaylı ve silinmemiş örnek profilde archived veya permanentDeleteInProgress tek başına doğruyken olumlu döndü. Bu yardımcı işlev testi, aktif bir öğrencinin özel içeriğe erişebildiğini göstermez. Bireysel işlemler açılmadan bu iki durum reddedilmeli ve katalog dahil doğrulanmalı.
3. **B1-03 · Puanlama.** Doğru şıklar A ve C iken iki hesaplayıcı da A+C için 2/2, A için 1/2 verdi. A+B+C için kurumsal sonuç 0/2, prototipin kullandığı varsayılan sonuç 2/2 oldu. A+A için sırasıyla 0/2 ve 1/2 çıktı. Bunlar işlev düzeyinde sentetik girişlerdir. Kurumsal arayüz iki farklı seçimle sınırlar. Bireysel tarafta aynı puanlama seçeneğini açıkça kullanmak gerekir.
4. **B1-04 · Tek deneme ve kurtarma.** Prototipin yeni belge oluşturan teslimi, tarayıcıda tutulan cevaplar ve sunucu süresi eksikliği birlikte ele alınmalı. Çift cihaz, eski sekme, süre bitişi, iade ve tekrar gönderim için [pilot ölçütleri](PROJECT_PLAN.md) geçerli. B1'de bireysel teslim açılmadı.
5. **B1-05 · Çoklu seçim bilgisi.** stripKeys, sanitizeReading tarafından oluşturulan answerCount alanını siliyor. Kurumsal [CreateReading](src/pages/CreateReading.jsx) iki doğru seçenek zorunlu tuttuğu için standart iki şıklı soruda ekranda üç şık seçilemiyor olması tek başına hata kanıtı değil. Ortak biçimde izin verilen seçenek sayısını koruyun ve farklı içerik şemalarını katalogda doğrulayın.

## Test eşlemesi ve B2 başlangıcı

- [B1 emülatör testleri](tests/b1_reading_emulator.test.cjs) gerçek çağrılabilir işlevlerin iş mantığını ve Firestore kurallarını sınar. Beş testin kapsamı anahtar gizliliği, hesap ayrımı, eşzamanlı teslim ve inceleme, eski deneme reddi ve çoklu seçim puanlamasıdır.
- [Yeniden başlatma](tests/attempt_restart_emulator.test.cjs), [öğretmen erişimi](tests/p0b_teacher_access_security.test.mjs), [puan değişmezliği](tests/MAXIMA_P0B2B_STEP749_OBJECTIVE_IMMUTABILITY.test.mjs), [vurgular](tests/reading_highlight_selection.test.cjs) ve [panel özeti](tests/dashboard_performance.test.mjs) mevcut korumaları tamamlar.
- İlk öneri B1-01'i ayrı, dar kapsamlı bir değişiklikte hata öncesi ve sonrası tarayıcı testiyle ele almak. B2'de önce bireysel profil kontrolü ve puan eşitliği, sonra sunucudaki deneme sözleşmesi. Ortak ekranı bu doğrulamaların ardından bağlayın. Yalnızca duraklatma ayarını kaldırarak pilot başlatmayın.
- Claude Code salt okunur risk ve test incelemesini yaptı. Codex kaynaklarla karşılaştırdı, iki şık kısıtını içerik oluşturma tarafında doğruladı, otomatik testleri yazdı ve tarayıcı kontrollerini yürüttü.
