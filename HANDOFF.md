# Maxima Individual · Buradan devam et

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Son tamamlanan adım** — Self-Study Manager panelinde bireysel Reading denemeleri listeleniyor ve gerekçeli teknik iade yapılabiliyor (Claude Code, yerel). [Kapalı pilot planı](B6_PILOT.md) hazır. 27 Aralık 2026'da kullanıcı onayıyla `0a36ef9` sürümünden yalnızca `selfStudyReading` işlevi canlıya yayınlandı. Web de kullanıcı onayıyla canlıda, son sürüm `342ab6b`. Aynı sürümden `submitReadingSecure`, `submitListeningSecure` ve `selfStudyReading` de canlıda. Pilot açık, ödeme kapalı.

**Sıradaki iş** — [Pilot planının](B6_PILOT.md) 8. adımı, katılımcılar. 7. adım (gerçek telefon) tamam. **Pilot canlıda açık**, yalnızca Padel sınavı ve yalnızca bireysel deneme hesabı için. İlk canlı deneme bilgisayarda tamamlandı ve doğru puanlandı. Hak telefon denemesi için iade edildi. Simülatör provasında bulunan Türkçe İ/ı puanlaması, iPhone yakınlaştırması ve teslim sonrası puan görünümü düzeltildi ve canlıda. `submitMockSecure` canlı kaynağı bilinmediği için yayınlanmadı, ayrıntı pilot planında. İkinci canlı deneme doğru puanlandı ama bilgisayarda çözüldü; üçüncü deneme telefonda sorunsuz tamamlandı. Yayın sonrası açık kalan sayfalardaki boş ekran yerelde düzeltildi, yalnızca web yayını gerekiyor ve onay bekliyor. Başka öğrenciye hak kullanıcının seçimi ve onayıyla verilir. Sorun çıkarsa `selfStudySettings/readingPilot` belgesinde `enabled` değeri `false` yapılır.

- Canlıda işlev ve bireysel ekranlar var. Web `342ab6b`, önceki sürüm `5371965`. Diğer 97 işlev farklı kayıtlardan yayınlanmış, toplu işlev yayını yapma. Ayrıntı [pilot planında](B6_PILOT.md).
- Pilot anahtarı ekrandan değil Firebase konsolundan değiştirilir. Gerçek telefon ve gerçek içerik (Padel) canlıda denendi.
- Teslim edilen denemede cevap anahtarı okuldaki gibi gösterilir. İade edilen denemede gösterilmez.

**Doğrulama** — [Test durumu](TEST_STATUS.md) içinde son olarak boş ekran düzeltmesi için 799/799 otomatik test, web derlemesi ve tarayıcı denemesi kayıtlı. Deneme hesapları sadece demo projelerinde. Erişim bilgileri ve gerçek soru metinlerini Git'e ekleme.

**Geri dönüş** — Boş ekran düzeltmesi öncesi yerel kayıt `dcab07c`, Telefon düzeltmesi öncesi yerel kayıt `b769ecb`, Yönetici iadesi öncesi yerel kayıt `b28a926`, B6 hazırlığı öncesi yerel kayıt `48c6e61`, B5 öncesi yerel kayıt `dfbad6c`, B4 öncesi yerel kayıt `f57df9f`, B3 öncesi yerel kayıt `cc0fbf0`, B2 öncesi yerel kayıt `29ac0ad`, B1.1 öncesi `2e5b614`. GitHub ortak dalı son bilinen `0bc265d`, canlı web referansı `79e90f1`. Aynı klasördeki yerel `individual/shared` dalında devam et. Doğrulanan Git yedekleri üst dizindeki outputs içinde.

[Devir usulü](PROJECT_STATUS.md) · [Plan](PROJECT_PLAN.md) · [Mimari](ARCHITECTURE.md) · [Değişiklikler](CHANGELOG.md)
