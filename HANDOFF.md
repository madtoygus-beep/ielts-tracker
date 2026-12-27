# Maxima Individual · Buradan devam et

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Son tamamlanan adım** — B4 yerelde tamamlandı (Claude Code). Okul ve bireysel Reading aynı ekranı kullanıyor. Bireysel panelde sınav listesi, devam etme ve geçmiş var. Pilot ayarı kapalı, ödeme kapalı. Git gönderimi ve yayın yok.

**Sıradaki iş** — B5, [on kabul senaryosunu](PROJECT_PLAN.md) iki hesap türüyle baştan sona doğrulamak. Kullanıcının talimatıyla başlar. Şu noktalar açık.

- Cihaz yedeği hesap ve deneme başına tek kayıttır. Aynı tarayıcıda iki sekme açıkken bir sekmenin kaydı diğerinin yedeğini silebilir. Cevap o sekme açık kaldıkça bellekte durur, sekme yenilenirse kaybolabilir.
- Başka sekmeye geçen deneme, eski sekmede ancak yeni bir kayıt denemesinde, bağlantı dönüşünde veya sekmeye dönüldüğünde salt okunur olur.
- Çoğaltılmış sekmenin ayrı kimlik alması birim testinde sınandı, gerçek tarayıcıda denenmedi. Teslim ile iadenin eşzamanlı çalışması da sınanmadı.
- Teslim edilen denemede cevap anahtarı okuldaki gibi gösterilir. İade edilen denemede gösterilmez, çünkü sınav yeniden başlatılabilir.

**Doğrulama** — [Test durumu](TEST_STATUS.md) içinde B4 için 782/782 otomatik test, web derlemesi, 4/4 devir testi ve uydurma içerikli tarayıcı denemesi kayıtlı. Deneme hesapları sadece demo projelerinde. Erişim bilgileri ve gerçek soru metinlerini Git'e ekleme.

**Geri dönüş** — B4 öncesi yerel kayıt `f57df9f`, B3 öncesi yerel kayıt `cc0fbf0`, B2 öncesi yerel kayıt `29ac0ad`, B1.1 öncesi `2e5b614`. GitHub ortak dalı son bilinen `0bc265d`, canlı web referansı `79e90f1`. Aynı klasördeki yerel `individual/shared` dalında devam et. Doğrulanan Git yedekleri üst dizindeki outputs içinde.

[Devir usulü](PROJECT_STATUS.md) · [Plan](PROJECT_PLAN.md) · [Mimari](ARCHITECTURE.md) · [Değişiklikler](CHANGELOG.md)
