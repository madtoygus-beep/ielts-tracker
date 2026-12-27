# Maxima Individual · Buradan devam et

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Son tamamlanan adım** — B5 yerelde tamamlandı (Claude Code). [On kabul senaryosu](PROJECT_PLAN.md) iki hesap türüyle geçti. Her sekme artık kendi cihaz yedeğini tutuyor, kapanan sekmenin yedeği sonraki sekmede kurtarılıyor. Pilot ayarı kapalı, ödeme kapalı. Git gönderimi ve yayın yok.

**Sıradaki iş** — B6, kapalı pilot. Kullanıcının ilgili sürüme ve hedefe açık onayı olmadan başlamaz. Onaydan önce şunlar açık.

- Canlıda bu işlevler ve ekranlar yok. Pilot için işlevlerin ve web uygulamasının yayını, katılımcı ve içerik seçimi, ardından `selfStudySettings/readingPilot` ayarı gerekir. Önce geri dönüş adımı yazılmalı.
- İşlevler hedef Node 22 ile, gerçek telefonda, Safari'de ve gerçek boyutta bir Reading içeriğiyle denenmedi.
- Başka sekmeye geçen deneme, eski sekmede ancak yeni bir kayıt denemesinde, bağlantı dönüşünde veya sekmeye dönüldüğünde salt okunur olur. Cevaplar ezilmez.
- Teslim edilen denemede cevap anahtarı okuldaki gibi gösterilir. İade edilen denemede gösterilmez.

**Doğrulama** — [Test durumu](TEST_STATUS.md) içinde B5 için 790/790 otomatik test, web derlemesi, 4/4 devir testi ve tarayıcı denemesi kayıtlı. Deneme hesapları sadece demo projelerinde. Erişim bilgileri ve gerçek soru metinlerini Git'e ekleme.

**Geri dönüş** — B5 öncesi yerel kayıt `dfbad6c`, B4 öncesi yerel kayıt `f57df9f`, B3 öncesi yerel kayıt `cc0fbf0`, B2 öncesi yerel kayıt `29ac0ad`, B1.1 öncesi `2e5b614`. GitHub ortak dalı son bilinen `0bc265d`, canlı web referansı `79e90f1`. Aynı klasördeki yerel `individual/shared` dalında devam et. Doğrulanan Git yedekleri üst dizindeki outputs içinde.

[Devir usulü](PROJECT_STATUS.md) · [Plan](PROJECT_PLAN.md) · [Mimari](ARCHITECTURE.md) · [Değişiklikler](CHANGELOG.md)
