# Maxima Individual · Buradan devam et

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Son tamamlanan adım** — B0, Codex ve Claude Code için ortak devir düzeni. Uygulama kodu değişmedi. B1 henüz başlamadı.

**B1 öncesi yedek** — Geliştirme kodu `0bc265d` ve canlı web kaynağı `79e90f1` ayrı klasörlerde geri yüklendi. Yayın kuralı yerel devir notlarına eklendi.

**İlk iş** — Kullanıcı B1'e geçilmesini istediğinde önce kurumsal Reading'in içerik okuma, süre, taslak, geri yükleme, teslim ve sonuç bağımlılıklarını çıkar. Başlangıç noktaları `src/App.jsx`, `src/pages/DoReading.jsx` ve `functions/lib/selfStudyPackages.js`. Kurumsal ve bireysel yolu yan yana belgeleyip mevcut testlerle ilişkilendir. Henüz bireysel pratiği açma.

**Doğrulama** — [TEST_STATUS.md](TEST_STATUS.md). Pilot senaryoları tasarlandı, henüz yürütülmedi. Son üretim referansı `79e90f1`. Güncel çalışma kaydını aşağıdaki komut gösterir.

**Yarım kalan işler** — B0 sonrasında planlanmış yarım kod değişikliği yok. Kota kesintisinde bu metin eski kalabilir. `node tools/handoff.mjs` çıktısındaki değişen, yeni ve hazırlanmış dosyaları mutlaka incele. Son test sonucu belirsizse yeniden çalıştır.

**Kapsam** — Ortak dal `individual/shared`. Canlıya yayın, öğrenci verisi üzerinde deneme ve ödeme açma yok. [Devir usulü](PROJECT_STATUS.md) · [Plan](PROJECT_PLAN.md) · [Mimari](ARCHITECTURE.md) · [Değişiklikler](CHANGELOG.md)
