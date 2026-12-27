# Maxima Individual · Buradan devam et

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Son tamamlanan adım** — B3 deneme akışı yerelde tamamlandı. Codex sunucu işlevini ve cihazdaki oturum yöneticisini yazdı, sonra durdu. Claude Code kullanıcı onayıyla devraldı, sekme devri denetimini düzeltti, testleri çalıştırdı ve kaydı kapattı. Bireysel pratik ve ödeme kapalı. Git gönderimi ve yayın yok.

**Sıradaki iş** — Kullanıcı istediğinde B4. [individualReadingSession.js](src/services/individualReadingSession.js) ortak Reading ekranına bağlanacak. Henüz hiçbir ekran bu dosyayı kullanmıyor. Başlarken dört noktayı ele al. writerId sessionStorage içinde tutulmasın, çoğaltılan sekme aynı kimliği alır. saved false ise yerel cevaplar öğrenciye gösterilsin. Öğrenci geri dönmezse süresi dolan deneme active kalır, geçmiş ve yönetici ekranı deadlineMs değerine baksın. Onay yanıtı kaybolduktan sonra yazmaya devam eden öğrenciye aynı sekmede de sürüm seçimi sorulabilir, bu akışı ekranda sına.

**Doğrulama** — [Test durumu](TEST_STATUS.md) içinde B3 kapanışı için 771/771 otomatik test, web derlemesi ve 4/4 devir testi kayıtlı. B3 oturum yöneticisi tarayıcıda denenmedi. Bireysel uçtan uca pilot henüz çalışmadı. Deneme hesabı sadece demo-maxima-qa içinde. Erişim bilgileri ve gerçek soru metinlerini Git'e ekleme.

**Geri dönüş** — B3 öncesi yerel kayıt `cc0fbf0`, B2 öncesi yerel kayıt `29ac0ad`, B1.1 öncesi `2e5b614`. GitHub ortak dalı son bilinen `0bc265d`, canlı web referansı `79e90f1`. Aynı klasördeki yerel `individual/shared` dalında devam et. Doğrulanan Git yedekleri üst dizindeki outputs içinde.

[Devir usulü](PROJECT_STATUS.md) · [Plan](PROJECT_PLAN.md) · [Mimari](ARCHITECTURE.md) · [Değişiklikler](CHANGELOG.md)
