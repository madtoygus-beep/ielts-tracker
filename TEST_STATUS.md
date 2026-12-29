# Maxima Individual · Test durumu

## Kurumsal referans

`79e90f1` sürümünde 87 dosyada 737 test geçti. Web derlemesi başarılıydı. Bu geçmiş sonuç sonraki değişiklikler için garanti oluşturmaz.

## Doğrulama yöntemi

- B0 için `node --test tools/handoff.test.mjs` geçici Git kopyalarında çalışır. Firebase, canlı kullanıcı, ağ veya npm bağımlılığı gerekmez.
- `npm test` Firestore ve Storage emülatörlerini `firebase.test.json` ile ayrı bir demo projesinde çalıştırır. Node 24 ve uyumlu Java gerekir. `npm run build` web derlemesidir. Normal geliştirme yapılandırması canlı projeye bağlanabilir. Veri yazan tarayıcı denemeleri sadece izole demo ortamında yapılır.
- Bireysel Reading pilotu henüz çalıştırılmadı. [On kabul senaryosu](PROJECT_PLAN.md) her iki hesap türü ve pilot ayarlarıyla doğrulanacak.
- Yeni kayıt için tarih, aşama, çalıştırılan komut, denenmiş sürüm, geçen ve kalan testler ile engelleri yaz. Gizli değerler veya gerçek öğrenci bilgileri ekleme.

## B0 · 27 Aralık 2026

- `npm test` yeniden çalıştırıldı. Kurumsal referansla aynı uygulama kodunda 87 dosyada 737/737 geçti. Emülatörler kapandı.
- `node --test tools/handoff.test.mjs` ile 4/4 geçti. İki yönde devir, geçersiz sahiplik, iki aracın aynı anda başlaması, ana dal uyarısı ve belge bağlantıları sınandı. Bunlar geçici Git kopyalarında komut düzeyinde yapılan testlerdir. Gerçek kota tüketilmedi.

## B0 · Yedekten geri yükleme

Git arşivinden ayrı dizinlerde `0bc265d` ve `79e90f1` geri alındı. İki kopyada Git bütünlüğü kontrol edildi. Mevcut yerel bağımlılıklarla `npm run build` iki kez başarılı oldu ve iki dist dizininin içerikleri aynı çıktı. Devir notu güncellemesinden sonra 4/4 devir testi geçti.

## B1 · 27 Aralık 2026

- Başlangıç kaydı `b17c19b`. `npm test` ile 88 dosyada **742/742** geçti. 737 mevcut teste [5 B1 testi](tests/b1_reading_emulator.test.cjs) eklendi. `npm run build` başarılı.
- Chrome'da demo hesaplarla cevap ve notun geri yüklenmesi, normal ve süre sonu teslimi, öğrenci sonuç incelemesi, öğretmen ekranında aynı puan ve bireysel bekleme ekranı doğrulandı. Bağlantı hatası sonrası yeniden gönderim çalıştı. [B1-01](B1_READING.md) açık kaldı. Tarayıcı denemeleri 742 sayısına dahil değil.
- Yerel kanıtlar çalışma klasörünün yanındaki work dizininde b1-suite.log, b1-build.log, b1-flow.log, b1-teacher.log, b1-timer.log ve b1-retry.log dosyalarında bulunur. Bu günlükler Git'e eklenmedi. Emülatörler kapatıldı.

## B1.1 · 27 Aralık 2026

- `2e5b614` üstünde ilk isteği kesince Chrome sayacı 2,2 saniye boyunca 01:58'de kaldı. Düzeltmeden sonra 2,4 saniyede 02:00'dan 01:58'e indi. `npm test` 88 dosyada 742/742, `npm run build` başarılı.
- İzole demo Auth, Functions ve Firestore ile Chrome'da [Playwright yardımcısı](tests/helpers/readingRetry.cjs) ayrıca 5/5 geçti. Manuel teslim hatası, otomatik teslim hatası, bekleyen istekte süre sonu, sunucu kaydından sonra yanıt kaybı, sıfır süreli taslağı yenileme. Yeniden denemede cevap ve not korundu, onaydan sonra taslak temizlendi. Süre sonunda düzenleme ve otomatik tekrar döngüsü yok.
- Yardımcı npm test dışında çalışır. 127.0.0.1 üzerindeki demo uygulamada S1 oturumu ve onay pencerelerini kabul eden sayfa gerekir. Her çalıştırmada q1 için London (A) doğru olan beş yeni ödev kimliği ver. manual ve lostResponse 2 dakika, expired, pending ve reload 0,05 dakika. Normal akışta yenileme ve teslim sonrası öğrenci ve öğretmen 1/1 gördü. Bireysel çalışma kapalı kaldı.

## B2 · 27 Aralık 2026

- `29ac0ad` üstünde ilk tur 750/750. Claude Code salt okunur incelemesi sonrası bozuk anahtar testi ve sunucu ret mesajı eklendi. Son `npm test` 89 dosyada 751/751, `npm run build` başarılı. `node --test tools/handoff.test.mjs` ayrıca 4/4.
- [B2 testleri](tests/b2_reading_emulator.test.cjs) 9/9. Yerel Firestore'da gerçek paket oluşturma, etkinleştirme, elle hak verme ve iptal çağrıları sınandı. Profil, ana kütüphane, kurumdan ayrım, hak değişimi, doğrudan veri erişimi, cevap gizliliği, puan eşitliği ve bozuk iki seçimli sorular denetlendi. Başlangıç yetkisi işlem içindeki yardımcıyla sınandı. Bireysel sınav başlatılmadı.
- İzole Chrome denemesi 6/6. B1.1'deki beş senaryoya iki dakikalık rejected ödevi ile 403 erişim reddi eklendi. Ağ kesintisi ve erişim reddi farklı öneriler gösterdi. Cevaplar korundu. Normal okul teslimi ve yenileme geçti. Tamamlanmış ödevde başlığı bekleyen harici kontrol zaman aşımına uğradı. Sonuç ekranında puanı ve cevabı kontrol eden tekrar, öğrenci ile öğretmende 1/1 ve London doğruladı.
- Arşivleme ve kalıcı silme süreci, açık demo bireysel oturumunu iki ayrı denemede giriş ekranına döndürdü. Pratik rotası kapalı. Chrome için kullanılan yerel Functions emülatörü, hedef Node 22 yerine bilgisayardaki Node 24 ile çalıştı. Canlı test veya yayın yapılmadı.

## B3 · Sunucu ilk tur · 27 Aralık 2026

`cc0fbf0` üzerinde ilk turda 90 dosyada 761/761 geçti. [B3 emülatör testleri](tests/b3_reading_emulator.test.cjs) 10/10. Bireysel pilota yalnızca ayrı demo projesinde izin verildi. Chrome'da kurumsal öğrenci taslak geri yüklemesi ve teslimi geçti, öğretmen aynı 1/1 sonucunu gördü.

## B3 · Kapanış · 27 Aralık 2026

- `db0c67c` üstünde `npm test` 91 dosyada **771/771**, `npm run build` başarılı. `node --test tools/handoff.test.mjs` ayrıca 4/4. Codex'in son turu 770/770 idi, sekme devri testi sonradan eklendi.
- [B3 emülatör testleri](tests/b3_reading_emulator.test.cjs) 13/13. Süre sınırında kapanış payı, boş denemenin sıfır puanı, iadeden sonra korunan sonuç, yanıtı kaybolan devrin tekrarı ve diğer sekme kaydederken devir eklendi.
- [Oturum testleri](tests/b3_reading_session.test.mjs) 7/7. Sahte sunucu yanıtlarıyla kayıp onay, çevrimdışı cevap, eski taslak, iki hesap, yavaş kayıt ve süre kilidi sınandı. Tarayıcıda ve gerçek ekranda denenmedi.
- Teslim ile iadenin eşzamanlı çalışması ayrıca sınanmadı. Günlükler work dizininde b3-final-suite.log ve b3-final-build.log.

## B4 · 27 Aralık 2026

- `f57df9f` üstünde `npm test` 92 dosyada **782/782**, `npm run build` başarılı, `node --test tools/handoff.test.mjs` 4/4. Sunucu 15/15, oturum 13/13, sekme kimliği 3/3.
- Görünüm betikle taşındı. Eski DoReading dosyasındaki her satır yeni iki dosyayla karşılaştırıldı, fark yalnızca bağlantı noktalarında. Kaynak metnini okuyan iki test yeni dosyaya yönlendirildi, koşulları değişmedi.
- Uydurma içerikle ve ayrı `demo-maxima-b4` emülatörleriyle uygulamanın yerleşik tarayıcısında denendi. Pilot kapalı ekranı, hak tüketmeyen hazırlık, başlatma, yenileme, kopan bağlantı ve kendiliğinden kayıt, iki sekme ve devir, iki sürümden birini seçme, yanıtı kaybolan teslim, süre bitimi ve puanlanmayan cevap bildirimi, geçmiş, vurgulama ve telefon genişliği geçti.
- Okul ödevinde taslak, bağlantı hatasından sonra yeniden teslim, sonuç ve yeniden açılınca inceleme geçti. Öğretmen ekranı, okulun süre sonu ve öğretmenin yeniden açtığı deneme bu turda tarayıcıda denenmedi. Functions emülatörü hedef Node 22 yerine Node 24 ile çalıştı.
- Çoğaltılmış sekme tarayıcıda, teslim ile iadenin eşzamanlı çalışması hiç denenmedi. Günlükler work dizininde b4-final-suite.log ve b4-final-build.log.

## B5 · 27 Aralık 2026

`dfbad6c` üstünde `npm test` 93 dosyada **790/790**, `npm run build` başarılı, `node --test tools/handoff.test.mjs` 4/4. Yeni [kabul testleri](tests/b5_acceptance_emulator.test.cjs) 6/6, oturum testleri 15/15. Tarayıcı denemesi uydurma içerikle ve ayrı `demo-maxima-b4` emülatörlerinde yapıldı.

| No | Sonuç | Kanıt |
|---|---|---|
| 1 | Geçti | Emülatör, tarayıcı. Kaybolan başlatma yanıtından sonra aynı deneme açıldı. |
| 2 | Geçti | Emülatörde eşzamanlı başlatma. Tarayıcıda ikinci sekme onaya kadar salt okunur. |
| 3 | Geçti | Emülatör, oturum testi, tarayıcı. Eski sekmenin gönderilmeyen cevabı görülebildi. |
| 4 | Geçti | Emülatör, tarayıcı (B4 turunda). Puanlanmayan cevap bildirildi. |
| 5 | Geçti | Emülatör, iki hesap türünde. Tarayıcıda yanıtı kaybolan teslim tek sonuç verdi (B4 turunda). |
| 6 | Geçti | Emülatör, tarayıcı. Sınav sürerken pilot kapatıldı, kayıt ve teslim sürdü. |
| 7 | Geçti | Emülatör ve oturum testi. Aynı tarayıcıda iki bireysel hesap ayrıca denenmedi. |
| 8 | Geçti | Emülatör. Bireysel hesap okul ödevini tarayıcıda da açamadı. |
| 9 | Geçti | Emülatör. İadenin teslim, kayıt ve çift iadeyle yarışı sınandı. |
| 10 | Geçti | Emülatörde okul başlangıç, çift teslim ve inceleme akışı pilot açık ve kapalıyken. Pilot ayarını yalnızca bireysel sunucu kodu okuyor. |

- Aynı cevaplar okul ve bireysel çağrılarda dokuz soru türünde aynı puanı verdi. Fazla, eksik ve tekrarlı seçimler dahil.
- Tarayıcıda okulun süre sonu kilidi ve elle yeniden gönderimi, öğretmenin aynı 1/4 puanı görmesi, "Reopen Answers" ile yeniden açma ve ikinci teslim (3/4, ilk deneme geçmişte) geçti.
- Çoğaltılmış sekme, aynı oturum deposunu paylaşan bir çerçeveyle gerçek tarayıcı kilitleri üzerinde denendi. Tarayıcının kendi sekme çoğaltma komutu kullanılmadı.
- Denenmeyenler: Node 22 işlev ortamı, gerçek telefon, Safari, gerçek sınav içeriği, yük. Günlükler work dizininde b5-suite.log ve b5-build.log.

## B6 hazırlığı · 27 Aralık 2026

- `48c6e61` üstünde `npm test` 93 dosyada **791/791**, `npm run build` başarılı. İçerik denetimi eklenmeden önceki kodla tüm testler Node 22.23.4 ile 790/790 geçti. Denetimden sonra B2, B3 ve B5 emülatör testleri Node 22 ile yeniden 31/31 geçti.
- Uydurma tam sınav (40 soru, 49 KB) ve büyük sınav (336 KB) demo emülatöründe, işlevler Node 22 ile çalıştırıldı. 30 öğrenci aynı anda tam sınavı 20'şer kayıtla çözdü. 30/30 tamamlandı, hepsi 40/40, hata yok. Kayıt ortancası 87 ms, %95'i 430 ms altında.
- İlk başlatma 22 saniye sürdü. Emülatör her eşzamanlı istek için ayrı süreç açıyor. Süreçler hazırken 337 KB'lık sınavda 1,5 saniye, işlem doğrudan çağrıldığında 0,3 saniye. Canlı süre ölçülmedi.
- Mac'te Safari 27.3.1 ile giriş, liste, başlatma, cevap, not, vurgulama, yenileme, kopan bağlantı, ikinci pencerenin salt okunur açılması, teslim ve puan geçti.
- İlk Safari denemesinde ekran boş kaldı. Neden Safari değil, uydurma içerikte başlık listesinin eksik olmasıydı. Gerçek içe aktarma başlıkları kopyalıyor. Yine de eksik içerik artık hak kullanılmadan reddediliyor, testi eklendi.
- Xcode bulunmadığı için iPhone simülatörü kullanılmadı. Gerçek telefon ve gerçek içerik denenmedi. Günlükler work dizininde b6-suite.log, b6-node22-suite.log ve b6-build.log.

## Yönetici iadesi · 27 Aralık 2026

- `b28a926` üstünde `npm test` 93 dosyada **792/792**, `npm run build` başarılı. B3 emülatör testleri 16/16. Yeni test yalnızca yöneticinin listeyi görebildiğini, listede cevap ve not olmadığını, gerekçenin öğrenciye gitmediğini sınar.
- Tarayıcıda uydurma içerikle devam eden ve teslim edilmiş iki sınav iade edildi. Boş gerekçe engellendi. Yanıtı kaybolan iade tekrar gönderildi, sunucuda tek iade ve tek hak oluştu. Öğrenci eski sınavda iptal mesajını, panelde yeniden başlatılabilir sınavı gördü.
- 200'den fazla deneme ve telefon genişliğinde yönetici ekranı denenmedi. Günlükler work dizininde b6-refund-suite.log ve b6-refund-build.log.

## Ücretsiz pakete hak verme · 27 Aralık 2026

- `npm test` 93 dosyada **792/792**, `npm run build` başarılı. Bu değişiklik için ayrı otomatik test yok.
- Demoda yönetici ücretsiz paket oluşturdu, etkinleştirdi ve bir öğrenciye hak verdi. Öğrenci panelinde yalnızca o sınav açıldı. Canlı panelde de ücretsiz paket oluşturuldu ve deneme hesabına hak verildi.

## Telefon düzeltmesi · 27 Aralık 2026

- `b769ecb` üstünde `npm test` 94 dosyada **796/796**, `npm run build` başarılı. [Yeni testler](tests/b6_phone_answers.test.cjs) Türkçe harfli cevapları, Vocabulary ayrımını, tarayıcı ile sunucu puanlamasının aynı olmasını ve cevap kutularının ayarlarını sınar.
- Öğretmen panelini sabitleyen imza testi bilerek yenilendi. O dosyada yalnızca Reading ve Listening inceleme karşılaştırması değişti.
- iPhone 18 Pro simülatöründe uydurma içerikle bireysel sınav: kutuya dokununca yakınlaştırma yok, klavye küçük harfle açıldı, "İnsects" ve "stone" ile 2/13 beklenen puan, puan teslimden sonra ekranda. Seçim listesi de yakınlaştırmadı.
- Demo tarayıcısında okul Reading'inde "İnsects", okul Listening'inde "ınsects" ve "İreland" doğru sayıldı, yanlış cevaplar yanlış kaldı.
- Denenmeyenler: gerçek telefon, Android klavyesi, deneme sınavı ekranı tarayıcıda, Listening not kutusu simülatörde. Writing ekranının kutuları kapsam dışıydı, yazısı hâlâ 14 piksel. Günlükler work dizininde b6-phone-suite.log ve b6-phone-build.log.

## Yayın sonrası boş ekran · 27 Aralık 2026

- `dcab07c` üstünde `npm test` 95 dosyada **799/799**, `npm run build` başarılı. [Yeni testler](tests/b6_page_reload.test.mjs) tek yenilemeyi, döngü olmamasını, bağlantı yokken ve başka hatalarda yenilenmemeyi sınar.
- Demo tarayıcısında giriş sayfası açıkken yeni derlemeye geçildi. Düzeltmesiz sürümde kayıt sayfası tamamen boş kaldı. Düzeltmeli sürüm kendini yeniledi ve yeni sayfayı açtı.
- Dosya kalıcı olarak eksikken tek yenilemeden sonra uyarı göründü, 4 saniye içinde yeni yenileme olmadı. Dosya geri gelince "Reload page" sayfayı açtı.
- Denenmeyenler: Safari ve telefon, sınav ekranından geçiş. Sayfa dışındaki iki küçük yükleme (giriş ekranındaki okul logosu ve hesap bilgisi) bu korumanın dışında. Günlükler work dizininde b6-reload-suite.log ve b6-reload-build.log.

## Deneme sınavı puanlaması · 28 Aralık 2026

- `npm test` 96 dosyada **801/801**. [Yeni test](tests/b6_mock_submit_emulator.test.cjs) `submitMockSecure` işlevini emülatörde gerçekten çalıştırır: puan, Writing görevi, puan kaydı, tekrar teslim ve yetkisiz öğrenci.
- Aynı test canlıdaki kodla (`79df4bc`) "İnsects" cevabında düştü, yeni kodla geçti.
- İki sürüm 20.000 rastgele sınavda karşılaştırıldı. Türkçe harf içermeyen cevaplarda fark yok, puanı düşen sınav yok.
- Web kodu değişmedi, derleme yeniden çalıştırılmadı. Deneme sınavı ekranı tarayıcıda denenmedi. Günlük work dizininde b6-mock-suite.log.

## Codex incelemesi ve düzeltmeler · 28 Aralık 2026

- `npm test` ile 97 dosyada **811/811** geçti, `npm run build` başarılı. Yeni [inceleme testleri](tests/b6_review_fixes.test.mjs) içerik denetimini, tarayıcı ve sunucu puanının aynı kalmasını ve kısmi puan yazısını, [oturum testleri](tests/b3_reading_session.test.mjs) çıkışta son kaydı, kayıp yanıtı ve süreyi sınıyor.
- B5 örnek sınavında `matchingInformation` sorusunun bölüm harfleri yoktu, ekranda cevaplanamazdı. Yeni denetim bunu yakaladı, örnek veriye harfler eklendi.
- `TeacherDashboard.jsx` imzası, yalnızca puan sayımı ve inceleme kartı değiştiği görülerek yenilendi.
- Uydurma içerikli demoda: cevap yazıp hemen geri dönünce sunucuda kayıtlı bulundu. İki şıklı soruda biri doğruyken "Partly correct (1/2)" yazdı, puan değişmedi.
- iPhone simülatöründe: Reading ve Writing'de klavye açıkken süre göründü, Writing kutusu sayfayı büyütmedi. İlk sayaç sürümü iPhone'da görünmüyordu, üst başlığın yerini ölçen sürümle düzeldi.
- Denenmeyenler: öğretmen ekranı, salt okunur sekme düğmesi, yetkisi kalkan yönetici, Listening ve deneme sınavı sayacı tarayıcıda, Android klavyesi.

## Hesap silme kontrolü · 28 Aralık 2026

- `61fd8e0` işlev koduyla `npm test`: 98 dosyada **814/814**. Web kodu değişmedi, derleme yeniden çalıştırılmadı. İşlev kodu da değişmedi, yalnızca test eklendi.
- [Yeni test](tests/b6_account_deletion_emulator.test.cjs), uydurma öğrencilerle emülatörde: önizleme dört bireysel kayıt türünü sayıyor ve veri değiştirmiyor. Gerçek silme çağrısı `failed-precondition` ile reddediliyor, hiçbir kayıt değişmiyor.
- **Tam silme doğrulanamadı.** Silme gövdesi yalnızca durdurma testin içinde atlanınca çalıştı: tek öğrencinin beş belgesi silindi, diğer öğrenci, ortak ödev ve okul teslimi korundu. Auth taklit edildi. Bu, yayınlanan kodun davranışı değildir.
- Yarış denemesi: liste okunduktan sonra, profil kilitlenmeden önce başlayan sınavın deneme, hak sayacı ve kaynak kopyası silinmeden kaldı. Geçici denemeydi, projeye eklenmedi.
- Sonuç: yayın durduruldu. Canlıya bağlanılmadı.

## Bireysel hesap silme yolu · 28 Aralık 2026

- `npm test`: 98 dosyada **819/819**. `npm run build` başarılı, web kodu değişmedi.
- [Silme testi](tests/b6_account_deletion_emulator.test.cjs) artık gerçek çağrıyla, korumayı atlamadan çalışıyor. Yalnızca Auth taklit ediliyor.
- Tek öğrencinin beş belgesi ve dosyası silindi, başka hiçbir belge değişmedi. Okul öğrencisi, öğretmen ve karışık etiketli hesap reddedildi. Yanlış onay, yetkisiz çağrı ve okul bağı hiçbir kaydı değiştirmedi.
- Kilitten hemen önce başlayan sınav da silindi, sonraki reddedildi. Sekiz eşzamanlı denemede geride kayıt kalmadı. Auth hatasında ve araya giren geri yüklemede tekrar çağrı silmeyi tamamladı.
- Kontrol: listeyi kilitten önce okuyan eski sıralama geçici bir kopyada denendi, iki yarış testi de düştü.
- Denenmeyenler: gerçek Auth, yönetici ekranı tarayıcıda, canlı. Yayın yapılmadı.

### Codex incelemesinden sonra

- Codex `93c4e12` için iki yayın engeli buldu, ikisi de kodda doğrulandı ve yayın yapılmadı: geri yükleme silme kilidini kaldırabiliyordu, silme kullanıcı dizinindeki okul dosyalarına uzanabiliyordu.
- Düzeltmeden sonra `npm test`: 98 dosyada **821/821**, `npm run build` başarılı. Silme dosyasında on test var.
- Gerçek `restoreManagedUser` çağrısı sınandı: silme sürerken ve yarıda kesilmişken reddediliyor, önce başlayan geri yükleme iki sıralamada da kilidi kaldırmıyor, normal geri yükleme bütün kayıtları koruyor.
- Dosya, öğretmen, sınıf, puan, mesaj, materyal ve Mock erişimi bağı olan hesap hiçbir şey değişmeden reddediliyor.
- Codex ikinci turda uygun buldu. Yayın sırası için uyarısı devir notunda.

### Yayın kontrolü · f78f6b6

- Yayından önce ve sonra 100 işlev karşılaştırıldı: yalnızca üç işlev değişti, hepsi çalışır durumda, iki Writing ayarı `true`. Üçü de oturumsuz çağrıyı 401 ile reddetti, canlı sitenin adresine izin veriyor.
- Canlıda oturumlu önizleme, silme veya geri yükleme denenmedi. Canlı veri değiştirilmedi.

## Padel içerik kontrolü · 28 Aralık 2026

- Canlı kopya salt okunur okundu ve canlıdaki `selfStudyReading` ile aynı kurallarla (`functions/lib`, `61fd8e0`) bellekte denetlendi. Metin veya cevap anahtarı hiçbir dosyaya yazılmadı, canlıda değişiklik yapılmadı.
- `validateReadingChoices` ve `validateReadingLayout` geçti. Süre 20 dakika, 13 soru, bütün cevaplar ekranda seçilebilir, yazılı beş cevabın hepsi metinde geçiyor ve kelime sınırına uyuyor.
- Anahtar 13/13, boş kâğıt 0/13 aldı. Büyük harf, fazla boşluk ve Türkçe İ puan kaybettirmedi. İki şıklı sorularda fazla işaretleme puan getirmedi. Öğrenciye giden kopyada cevap alanı yok.
- Anahtar içerik olarak da kontrol edildi: Claude sınavı anahtarı görmeden çözdü, 13 cevabın hepsi anahtarla aynı çıktı. Birden fazla doğru cevabı olan soru görülmedi.
- Yazılı beş soruda başka kabul edilen cevap tanımlı değil. 5. soruda sayının rakamla veya yazıyla tam yazılışı ve 6. soruda başına "the" eklenmiş cevap puan almıyor. Hata değil, içerik tercihi.

## Kabul edilen yazılışlar · 28 Aralık 2026

- Canlı Padel kopyasında yalnızca 6. sorunun kabul edilen cevap alanı değişti. Yazmadan önceki ve sonraki belge alan alan karşılaştırıldı. İçerik denetimi geçti, anahtar 13/13, "the plants" puan alıyor.
- `npm test`: 98 dosyada **822/822**, `npm run build` başarılı. Yeni test: listedeki "35,000,000" bütün kalıyor, "35" ve "000" puan almıyor, virgüllü eski metin kaydı aynı çalışıyor, tarayıcı ve sunucu aynı sonucu veriyor.
- Kullanıcı onayıyla `b8385e4` yayınlandı: önce yalnızca `selfStudyReading` (diğer 99 işlev aynı, 100 işlev çalışır durumda, oturumsuz çağrı 401), sonra web (ana sayfa ve 59 dosya derlemeyle aynı).
- En son canlı Padel'de 5. sorunun kabul edilen cevap alanı değişti, başka alan değişmedi. Canlı kopya yayınlanan kurallarla bellekte puanlandı: "35,000,000" ve "the plants" puan alıyor, "35" ve "000" almıyor, anahtar 13/13. Bu sürümle canlıda sınav teslim edilmedi.
- Web karşılaştırması için derleme, `.vercelignore` içindeki dosyalar çıkarılarak yapılmalı. Çıkarılmazsa stil dosyası ve bütün dosya adları farklı çıkar.

## Okuldaki Padel · 28 Aralık 2026

- Okul kaydında yalnızca 6. sorunun kabul edilen cevap alanı değişti, belge önce ve sonra alan alan karşılaştırıldı. Canlıdaki okul (`342ab6b`) ve deneme sınavı (`e36a638`) puanlama kodlarıyla bellekte denendi: "the plants" puan alıyor, "plant" ve "the" almıyor. Canlıda teslim yapılmadı, eski puanlar değişmedi.
- `b8385e4` puanlaması canlıdaki iki sürümle 20.000 rastgele sınavda karşılaştırıldı, virgüllü metin kayıtlarında farklı puan çıkmadı. İki işlevin yayın provası geçti, yayın yapılmadı.
- Kullanıcı onayıyla iki işlev `b8385e4` sürümünden yayınlandı (19.04-19.06). Yalnızca ikisi değişti, diğer 98 işlev aynı, 100 işlev çalışır durumda, iki Writing ayarı `true`, oturumsuz çağrılar 401. Uygulama kodu son 822/822 testten beri değişmediği için testler yeniden çalıştırılmadı.
- Ardından okul kaydında yalnızca 5. sorunun kabul edilen cevap alanı değişti. Yayınlanan iki puanlama koduyla bellekte: "35 million" ve "35,000,000" puan alıyor; "35", "000" ve "35000000" almıyor. Canlıda teslim yapılmadı.

## B7.1 · 29 Aralık 2026

- `npm test` ile 100 dosyada **836/836** geçti, `npm run build` başarılı. Yeni testler: [modüller](tests/b7_modules_emulator.test.cjs) (11) ve [ses konumu ve cevap yedeği](tests/b7_audio_position.test.mjs) (3).
- Ayrı demo projesinde uydurma hesaplarla tarayıcıda: Listening 12/12 ve Vocabulary 6/6 baştan sona, yenilemede cevap, not ve ses konumu (160. saniye, ilk parçanın ötesi, kendiliğinden çalmadan), teslimde konumun silinmesi, yönetici listesi ve iade.
- Okul Listening ve Vocabulary aynı veriyle eski (`41596b5`) ve yeni derlemede yan yana çalıştırıldı. Bilinen küçük işaretleme farkları (kilit sarmalayıcısı, sınıf sırası, klavye özellikleri) dışında sekiz ekran durumunun HTML'i, iki onay metni ve puanlar aynı.
- Kasa ayarı yokken, boşken, yanlışken veya yedek kasayı gösterirken içe aktarma hiçbir şey kopyalamadan aynı açık iletiyle durdu.
- Codex Node 22 üzerinde bağımsız sınav kopyalarıyla okul puanlamasına eşit sonuç aldı. Doğru cevaplarla Listening 10/10, Vocabulary 30/30. Sesin tamamı iki parçada asıl dosyayla eşleşti. Eksik kayıt ve harita hak tüketmedi. Tek hak, iki sekme, gecikmiş cevap, tekrar teslim ve çift iade kontrolleri geçti.
- Codex tarayıcıda önceki okul sürümünden iki taslağı açtı, iki teslim de 1/1 sonuçlandı. Yerel bireysel öğrencide yenileme sonrası ses 8. saniyede duraklatılmış açıldı. Not, işaret, cevaplar ve süre korundu. Vocabulary için üç cevap türü geri geldi. Yönetici iadesi yalnızca ilgili modüle bir hak geri verdi.
- Codex canlıda 103 işlevi etkin buldu. Diğer 97 işlevin kayıtları ve 20 işlevin Writing ayarları değişmedi. Dört bireysel sınav ve medya işlevi oturumsuz istekleri reddetti. Vercel'de iki alan adı da `a161fe7` sürümüne bağlıydı. Yönetici panelinde üç liste hatasız açıldı.
- Yayın sonrası karşılaştırma [devir notunda](HANDOFF.md). Canlıda teslim yapılmadı.

## B7.2 bireysel Writing · 29 Aralık 2026

- `npm test` ile 101 dosyada **848/848** geçti, `npm run build` başarılı. Yeni test: [Writing](tests/b7_writing_emulator.test.cjs) (12). Yapay zekâ sağlayıcısı sahte yanıtla değiştirildi, dışarıya istek gitmedi.
- Kapsam: kapalı pilot, eksik görsel veya soru metninde harcanmayan hak, taslak sınırları, iki sekme, süre sonu, iade, kapalı yapay zekâ anahtarı, eşzamanlı iki istekte tek çağrı, başarısız istekte tek yeniden deneme, kayıt hatasında raporun korunması, aylık sınır, yetkisiz hesaplar, okul koleksiyonlarının değişmemesi.
- Ayrı demo projesinde uydurma hesaplarla tarayıcıda: başlatma, yazma, yenileme, teslim, başarısız ve başarılı rapor, sayfadan ayrılıp dönme, yönetici listesi, iade, 375 piksel genişlik. Süre onay sorusu açıkken bitince son kelimeler teslime girdi. Rapor hazırlanırken iade edilince sorgu durdu. Cihazdaki farklı metin gösterilirken rapor bölümü gizlendi.
- Okulun Writing sayfası eski ve yeni derlemede yan yana, tam sınav ve yalnızca Task 2 ile çalıştırıldı: açılış, yazma, görsel büyütme, taslak kaydı, geri yükleme, teslim ve öğretmen yorumu ekranlarının HTML'i ve onay metinleri aynı. Yalnızca Task 1 sınavında tek fark, iki demo hesabının kimlik uzunluğundan gelen yapay zekâ uyarı metniydi.
- Eski derleme `41596b5` kaydından. Codex'in ikinci incelemesi `28708c2` için yayın engeli bulmadı.
- Yayın sonrası karşılaştırma [devir notunda](HANDOFF.md). Canlıda teslim yapılmadı.

## B8 son saniyeler ve Writing modeli · 29 Aralık 2026

- `7d34401`: `npm test` ile 102 dosyada **856/856**, `npm run build` başarılı, süre bitimi ve onay soruları demoda tarayıcıda denendi. Codex canlı web dosyalarını karşılaştırdı.
- `f14550d`: 103 dosyada **859/859**. Test, isteğin model ve akıl yürütme düzeyi dışında `28708c2` ile aynı olduğunu sabitliyor. Codex'in gerçek 16 isteğinde 15 rapor geldi, biri eski modelin 404 yanıtıydı.
- Ölçüt adayı `9c09d5f`: 859/860. Kalan test, sızıntı denetiminin "asks" kelimesine takılması. Aday yayınlanmayacak.

## B9 bireysel Speaking · 29 Aralık 2026

- `npm test` ile 105 dosyada **874/874**, `npm run build` başarılı. Yeni testler: [sunucu](tests/b9_speaking_emulator.test.cjs) (9) ve [ekran adımları](tests/b9_speaking_screen.test.mjs) (5). İlk tam koşu 872/873 idi: ekranın kodunu tek başına çalıştıran eski test yeni `teacherReview` ayarını tanımıyordu. Test düzeltildi ve okul metninin aynı kaldığı ayrıca sınandı.
- Kapsam: kapalı pilot, yetkisiz hesaplar, harcanmayan hak, soru saati, erken bitirme, iki sekmeden farklı ses, başka kullanıcının ve yöneticinin ses erişimi, yükleme sürerken iade veya hesap silme, silmede ses dosyaları, okul kayıtlarının değişmemesi, dışarıya istek gitmemesi. Codex ayrı emülatörde 11 ve 5 testle doğruladı.
- Ayrı demo projesinde, mikrofon yerine üretilmiş sesle tarayıcıda baştan sona: cevap kaydedilirken çıkış (cevap kaydedildi, sonraki sorunun saati başlamadı), 2. soruda yenileme ve sesin kurtarılması, süre sonunda teslim, dinleme, cihazda kopya kalmaması, 375 piksel genişlik, içerik kopyalama, yönetici listesi ve iade.
- Aynı demoda okulun Speaking alıştırması mikrofon denemesinden teslime kadar çalıştı.
- Denenmedi: gerçek mikrofon, telefon, Safari, canlı ortam.

## B9.1 Speaking eşitlemesi · 29 Aralık 2026

- `npm test` ile 105 dosyada **883/883**, web derlemesi başarılı. Sunucu testleri 12, ekran adımları 11 oldu.
- Yeni kapsam: ikinci cihazın yalnızca görmesi, onaysız veya eski sürümle devralmanın reddi, saatin uzamaması, eski cihaza zamanında dönüş, yükleme sürerken taşınma (dosya kalmıyor), kaybolan yanıtın tekrarı, iade, geç gelen eski yanıt, sahiplik alanı olmayan eski deneme, kurtarılan sesin saati ve uyarısı, kurtarılamayan ses, açılamayan sonraki soru.
- Ayrı demoda iki tarayıcı kökeni iki cihaz gibi kullanıldı (üretilmiş ses): 1. soruda ikinci cihaz bekledi, 2. soruda devraldı, ilk cihaz birkaç saniyede kaydı bıraktı. Kayıt sırasında yenilemede sahiplik korundu, süre dolunca "Continue without audio" açıldı, uyarı 3. soruda görünmedi. Teslimden sonra ilk cihazdaki kopya silindi, başka denemeninki kaldı.
- Aynı demoda okulun Speaking alıştırması kayıttan teslime kadar çalıştı. Okulun Mock Speaking'i tarayıcıda denenmedi, ortak ekran adımları testlerle sınandı.
- Denenmedi: gerçek mikrofon, telefon, Safari, canlı ortam.
