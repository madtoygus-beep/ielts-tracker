# Maxima Individual · Uygulama planı

**Durum** — [B1 envanteri](B1_READING.md), B1.1 sayaç düzeltmesi, B2 erişim kontrolleri, B3 deneme akışı, B4 ortak ekran ve B5 kabul senaryoları tamamlandı. B6 [pilotu](B6_PILOT.md) canlıda yalnızca deneme hesabıyla doğrulandı, öğrenci alımı kullanıcı kararıyla bekliyor. Güncel aşama [HANDOFF.md](HANDOFF.md) içinde.


## İlk teslim

Deneme hesabıyla oturum açan bireysel öğrenci, kendisine elle tanımlanmış ücretsiz paketteki bir Reading sınavını kurumsal öğrenciyle aynı ekranda açacak. Cevapları kaydedilecek, sayfayı yenilediğinde kalan süreyle devam edecek, teslimden sonra puanını ve geçmişini görecek. Bu aşamada ödeme alınmayacak.

## Uygulama sırası

1. **Mevcut davranışı kaydet.** Ayrı bir geliştirme dalında çalışan sürümü referans al. Kurumsal Reading ekranının içerik, yetki, taslak, süre, puanlama, teslim ve yönlendirme bağımlılıklarını çıkar. Mevcut testleri tekrar çalıştır. Okul ödevini açma, devam etme ve öğretmenin sonucu görme akışını kaydet.
2. **Hesap türlerini ayır.** Bireysel içerik yalnızca yönetici tarafından erişime açılan kütüphaneden gelsin. Sunucu hesap türünü, paket hakkını ve içerik erişimini denetlesin. Okulun mevcut teslim işlevi bireysel hesabı reddetmeye devam etsin. Kurumsal kayıtları taşımadan bireysel denemeleri ayrı tut.
3. **Deneme akışını kur.** Hazırlıkta bağlantı ve yetki kontrolü yap. Başlatıldığında sunucu hak kullanımını, tek etkin denemeyi ve bitiş zamanını birlikte kaydetsin. Her denemede yalnızca bir sekme yazabilsin. Sunucu onayı bekleyen cevapları öğrenci görebilsin. Teslim tekrarlandığında aynı sonuç dönsün.
4. **Ortak Reading ekranını bağla.** Aynı soru görünümü, gezinme, sayaç ve puanlama mantığı iki farklı veri kaynağıyla çalışsın. Bireysel panelde ilk aşamada sınav listesi, devam etme ve sonuç geçmişi yeterli. Mevcut kurumsal bağlantılar ve öğretmen akışı korunsun.
5. **İki hesap türünü doğrula.** Firebase emülatörleri ve deneme hesaplarıyla aşağıdaki senaryoları ve mevcut testleri çalıştır. Aynı içerikle aynı cevapların iki tarafta aynı puanı verdiğini kontrol et. Sonuçları ve eksikleri raporla.
6. **Kapalı pilotu ayrı onayla aç.** Yalnızca seçilen içerik ve katılımcılar erişebilsin. Hesaplar arası veri karışması, onaylanmış cevap kaybı, çift hak tüketimi veya kurumsal test hatasında ilerleme durur. Gerekirse ortak ekran değişikliği geri alınır. Normal pilot kapanışında devam eden denemeler korunur.
7. **Kapsamı genişlet.** Listening ve Vocabulary (B7.1) ile maliyet sınırlı Writing ve AI (B7.2) canlıda, pilotları kapalı. Speaking (B9) yerelde hazır, yayın kararı bekliyor. Ardından kişisel panel ve yönetim, son olarak Full Mock. Her modülde iki hesap türünü de dene. Paket yönetimi, ödeme ve otomatik aktivasyon, satış sayfası ve yük testleri genel açılıştan önce tamamlanır. Kişisel çalışma planı daha sonra eklenebilir.

## Tartışmada değişen kararlar

- Paket hakkı denetimi, kurtarma ve ilk sonuç ekranı Reading pilotuna alındı.
- Ücretsiz pilotta hak ayırma işlemi yok. Hazırlık ekranını açmak hak tüketmez.
- Süre dolduğunda sunucunun zamanında aldığı son geçerli kayıt puanlanır. Onay yanıtı kaybolduysa önce sunucudaki kayıtla karşılaştırılır. Puana girmeyen yerel cevaplar öğrenciye bildirilir.
- Paket süresi bitse de başlamış sınav kendi süresi içinde tamamlanabilir. Yeni deneme için geçerli hak gerekir.

## Kabul senaryoları

Aşağıdaki liste test tasarımıdır. Sonuçlar [test durumunda](TEST_STATUS.md) B5 başlığı altında.

| No | Deneme | Geçme koşulu |
|---|---|---|
| 1 | Başlat yanıtı yolda kayboluyor | Tekrar denemede aynı sınav ve kalan süre dönüyor, ikinci hak kullanılmıyor. |
| 2 | İki cihaz aynı sınavı eşzamanlı başlatıyor | Tek deneme açılıyor. İkinci cihaz onayla devralana kadar yalnızca okuyabiliyor. |
| 3 | Eski sekme yeniden bağlanıyor | Yeni cevaplar ezilmiyor. Gönderilemeyenler eski sekmede görülebiliyor. |
| 4 | Süre sonunda çevrimdışı cevap kalıyor | Geçerli sunucu kaydı puanlanıyor. Puanlanmayan cevap sessizce silinmiyor. |
| 5 | Teslim iki kez gönderiliyor | Tek sonuç oluşuyor. İki istek aynı sonucu alıyor. |
| 6 | Pilot devam eden sınav sırasında kapatılıyor | Yeni başlangıç engelleniyor. Mevcut deneme kaydedilip teslim edilebiliyor. |
| 7 | Aynı tarayıcıda iki hesap aynı içerik kimliğini kullanıyor | Taslaklar ve sonuçlar cihazda ve sunucuda ayrı kalıyor. |
| 8 | Yetkisiz içerik açılmaya çalışılıyor | Sunucu erişimi reddediyor. Cevap anahtarı teslimden önce gönderilmiyor. |
| 9 | Teknik arıza iadesi iki kez onaylanıyor | Tek iade kaydediliyor. Gerekçe ve onaylayan kayıtlı, gerekçesiz iade engelli. |
| 10 | Bireysel pilot açıkken ve kapalıyken kurumsal testler koşuyor | Her iki durumda tüm kurumsal testler geçiyor. Bireysel hesap okula teslim yapamıyor. |

Ek kontrollerde paket bitişi, sayfa yenileme, sunucunun onayladığı cevapların geri yüklenmesi ve iki hesap türünde eşdeğer puanlama ayrıca sınanacak.

## İş bölümü

Claude ilk kabul senaryolarını hazırladı. Codex veya Claude Code, kullanıcının verdiği görevle [devir düzenine](PROJECT_STATUS.md) göre uygulamayı sırayla üstlenebilir. Pilot kapsamı ve yayın kararı ürün sahibine aittir.
