# Maxima Tracker · Codex

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

Bu klasör Maxima Individual için ortak çalışma kopyasıdır. İlk olarak kökteki [HANDOFF.md](HANDOFF.md) dosyasını oku, ardından `node tools/handoff.mjs` çalıştır. [PROJECT_STATUS.md](PROJECT_STATUS.md) içindeki devir usulünü uygula. Eski JSON durum kaydı arşivdir.

- Yalnızca inceleme yaparken sahiplik alma. Düzenlemeden önce `node tools/handoff.mjs start codex` kullan. Claude kota nedeniyle durmuşsa ve kullanıcı devam etmeni istediyse `node tools/handoff.mjs takeover codex claude` kullan. Aktif bir oturumun çalışmasını devralma.
- Yarım kalan değişiklikleri incele, son doğrulanmış adımdan ilerle. Mevcut dosyaları sıfırlama. Her küçük adımda devir ve test kayıtlarını güncelle.
- İş bitiminde `node tools/handoff.mjs finish codex` çalıştır. Bu komut Git gönderimi yapmaz.
- B0 onayı yalnızca çalışma düzeni içindir. Sonraki geliştirme kullanıcının talimatıyla başlar. Ana dala gönderim ve Firebase veya Vercel canlı yayını için ilgili yayın onayı gerekir.
