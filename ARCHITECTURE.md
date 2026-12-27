# Maxima Individual · Teknik kararlar

## Mevcut sistem

React ve Vite istemcisi, Firebase Auth, Firestore, Storage ve Cloud Functions kullanır. Web uygulaması Vercel'de çalışır. Kurumsal sürüm referansı `79e90f1`. İlk inceleme için harita aşağıda.

| Alan | Başlangıç dosyası | Korunacak davranış |
|---|---|---|
| Rotalar | `src/App.jsx` | Bireysel pratik bağlantısı şimdilik öğrenci paneline döner. |
| Bireysel hesap | `src/pages/SelfStudyDashboard.jsx` | Profil ve hesap türü denetlenir. |
| Kurumsal Reading | `src/pages/DoReading.jsx` | Mevcut öğrenci, ödev, sonuç ve gezinme davranışı korunur. |
| Paket ve içerikler | `functions/lib/selfStudyPackages.js` | Bireysel pratik ve teslim kapalıdır. Satın alma etkin değildir. |
| Sunucu | `functions/index.js` | Bireysel hesap kurumsal ödev teslim edemez. |
| Veri erişimi | `firestore.rules`, `storage.rules` | Okul içeriği ve kullanıcı verileri ayrıdır. |

## Pilot için tasarım kararları

- Tek Reading görünümü iki veri kaynağıyla çalışacak. Sunucu hesap türünü ve içerik hakkını belirleyecek. Bireysel içerik yalnızca açıkça seçilen katalogdan gelecek.
- Hesap, kapsam, içerik ve deneme kimlikleri her taslağı ayıracak. Kurumsal sonuçlar taşınmayacak. Aynı sınava eşzamanlı istekler tek etkin deneme açacak. Sunucu süreyi, düzenleme yetkisini ve kayıt sırasını denetleyecek.
- Hazırlıkta hak tüketilmeyecek. Başlatma ve hak kullanımı birlikte kaydedilecek. Tekrar teslim aynı sonucu döndürecek. Sunucuya ulaşmayan cevapların durumu öğrenciye gösterilecek.
- Normal pilot kapanışında yeni denemeler engellenecek, devam eden denemeler tamamlanabilecek. Erişim ihlalinde güvenliği öncele ve etkilenen işlemi durdur.
- Ayrıntılar ve kabul koşulları [uygulama planında](PROJECT_PLAN.md). B1 doğrulaması ve kalan farklar [Reading envanterinde](B1_READING.md). Planlanmış özellikleri çalışıyor olarak raporlama.
