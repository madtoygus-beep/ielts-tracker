# Maxima Individual · Buradan devam et

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Son tamamlanan adım** — Self-Study Manager panelinde bireysel Reading denemeleri listeleniyor ve gerekçeli teknik iade yapılabiliyor (Claude Code, yerel). [Kapalı pilot planı](B6_PILOT.md) hazır. 27 Aralık 2026'da kullanıcı onayıyla `0a36ef9` sürümünden yalnızca `selfStudyReading` işlevi canlıya yayınlandı. Ardından `58b64be` kullanıcı onayıyla `main` dalına gönderildi ve web canlıya çıktı. Pilot ayarı kapalı, ödeme kapalı.

**Sıradaki iş** — [Pilot planının](B6_PILOT.md) 6. adımı. 5. adımın okul öğrencisi, öğretmen ve bireysel hesap kontrolleri canlıda geçti. Kullanıcının seçeceği sınavlar ana kütüphaneye ve pakete alınır, hak önce yalnızca bireysel deneme hesabına verilir. Bunun için önce iki engel çözülmeli: seçilen sınav ortak kütüphanede yok, canlı panel ücretsiz pakete hak veremiyor. İkincisi yerelde düzeltildi, web yayını onay bekliyor. Canlı kayıt değiştiren her adım ve pilotun açılması ayrı onay ister. Sorun çıkarsa web `79e90f1` sürümüne döner, bu da onay ister.

- Canlıda işlev ve bireysel ekranlar var. Web `58b64be`. Diğer 99 işlev farklı kayıtlardan yayınlanmış, toplu işlev yayını yapma. Ayrıntı [pilot planında](B6_PILOT.md).
- Pilot anahtarı ekrandan değil Firebase konsolundan değiştirilir. Gerçek telefon ve gerçek sınav içeriği denenmedi.
- Teslim edilen denemede cevap anahtarı okuldaki gibi gösterilir. İade edilen denemede gösterilmez.

**Doğrulama** — [Test durumu](TEST_STATUS.md) içinde yönetici iadesi için 792/792 otomatik test, web derlemesi ve tarayıcı denemesi kayıtlı. Deneme hesapları sadece demo projelerinde. Erişim bilgileri ve gerçek soru metinlerini Git'e ekleme.

**Geri dönüş** — Yönetici iadesi öncesi yerel kayıt `b28a926`, B6 hazırlığı öncesi yerel kayıt `48c6e61`, B5 öncesi yerel kayıt `dfbad6c`, B4 öncesi yerel kayıt `f57df9f`, B3 öncesi yerel kayıt `cc0fbf0`, B2 öncesi yerel kayıt `29ac0ad`, B1.1 öncesi `2e5b614`. GitHub ortak dalı son bilinen `0bc265d`, canlı web referansı `79e90f1`. Aynı klasördeki yerel `individual/shared` dalında devam et. Doğrulanan Git yedekleri üst dizindeki outputs içinde.

[Devir usulü](PROJECT_STATUS.md) · [Plan](PROJECT_PLAN.md) · [Mimari](ARCHITECTURE.md) · [Değişiklikler](CHANGELOG.md)
