# Maxima Individual · Ortak çalışma düzeni

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Tek güncel iş kaydı** [HANDOFF.md](HANDOFF.md) dosyasıdır. `PROJECT_STATUS.json` eski bir sürümün arşividir. [Plan](PROJECT_PLAN.md) ve [test durumu](TEST_STATUS.md) ayrı izlenir. Proje kökü, bu dosyayla `package.json` dosyasının birlikte olduğu klasördür.

## Aynı bilgisayarda devam

1. Claude Code veya Codex ile aynı yerel proje klasörünü aç. Farklı çalışma ağacı kullanırsan kaydedilmemiş değişiklikleri göremezsin.
2. `node tools/handoff.mjs` çalıştır. Komut internete bağlanmadan devir notunu, son yerel kaydı, çalışma sahibini ve Git durumunu gösterir. Dal `individual/shared` olmalı. `git diff` ve `git diff --cached` ile yarım kalan işi incele. Yeni dosyaları ayrıca kontrol et. Gizli dosya içeriklerini paylaşma.
3. Diğer araç çalışıyorsa bekle. Çalışma boşsa kendi aracının başlangıç komutunu kullan. Aynı araçta kesilmiş oturuma dönüyorsan ve başka oturum çalışmıyorsa mevcut sahipliği koru. Kota nedeniyle diğer aracın durduğu doğrulandıysa ve kullanıcı devam istediyse devral.
4. Her küçük işten **önce** HANDOFF'a hedefi ve ilgili dosyaları yaz. Adım sonunda tamamlanan kısmı, yarım işi, test sonucunu ve sıradaki tek somut işlemi güncelle. Test kanıtı TEST_STATUS'a, tamamlanan değişiklik CHANGELOG'a gider. Kod değiştiyse mimari ve planı gerektiğinde güncelle.
5. Sadece gözden geçirdiğin dosyaları adıyla Git'e ekle. `git diff --cached --check` ve `git diff --cached --stat` sonrası küçük bir kayıt oluştur. Başka kopyaya aktarılacaksa yayın tetikleyebilecek gönderim için açık onayı kontrol et. Onay varsa ortak dala gönder ve uzak kaydı doğrula. Gönderilemediyse yerel kaldığını belirt. Oturum sonunda çalışma sahipliğini bırak.

| Eylem | Codex | Claude Code |
|---|---|---|
| Başla | `node tools/handoff.mjs start codex` | `node tools/handoff.mjs start claude` |
| Duran diğer araçtan devral | `node tools/handoff.mjs takeover codex claude` | `node tools/handoff.mjs takeover claude codex` |
| Bırak | `node tools/handoff.mjs finish codex` | `node tools/handoff.mjs finish claude` |

Sahiplik işareti bu Git çalışma ağacında tutulur. Komutu kullanan araçları uyarır. Editörleri kilitlemez, diğer klonları izlemez, kota bitişini algılamaz ve sohbet aktarmaz. Kaydedilmemiş editör içeriği geri getirilemez. Bir adım tamamlandığında dosyaları diske kaydet.

## Başka bir bilgisayar veya temiz kopya

Aynı GitHub deposuna erişimle `git clone --branch individual/shared https://github.com/madtoygus-beep/ielts-tracker.git maxima-individual` çalıştır. Klasöre geç ve aynı başlangıç denetimini uygula. Devir denetimi için Git ve Node yeterli. Uygulama bağımlılıkları için Node 24 ile `npm ci` ve `npm ci --prefix functions` kullan. Var olan yerel bağımlılıkları durduk yere değiştirme.

Mevcut kopyada önce yerel işi kontrol et, sonra `git fetch origin individual/shared` ve `git status -sb` ile karşılaştır. Yalnızca temiz ve geride kalan ortak dalı `git merge --ff-only FETCH_HEAD` ile ilerlet. Ayrışma varsa otomatik birleştirme, sıfırlama veya zorla gönderim yapma. Diğer cihaz yalnızca GitHub'a ulaşmış kayıtları görebilir. Eşzamanlı iki kopyada aynı işi yürütme.

**Ortak dal** için yalnızca izinli gönderimlerde kullanılacak komut `git push origin HEAD:refs/heads/individual/shared`. Önce dalı ve değişiklikleri kontrol et. Bu dalın gönderimi Vercel ön izlemesini tetikleyebilir. Üretim dalı `main` ve Firebase yayını ayrı işlemlerdir. Gizli anahtarlar, yerel yapılandırma, konuşma bağlantıları, üretim verileri ve gerçek öğrenci bilgileri kayda girmez.


## Geri dönüş ve model tercihi

B1 öncesi başlangıç kayıtları geliştirmede `0bc265d`, canlı web sürümünde `79e90f1`. Kod yedeği `Maxima-B0-20261227` klasöründe depo dışında saklanır. Geri dönüşü yeni, boş bir klasörde doğrula. Çalışma kopyasının üzerine yazma. Bu arşiv canlı Firebase verilerini içermez.

Maxima oturumlarında tercih edilen düşünme düzeyi yüksek. Bu ayar Codex’te GPT-6.3 Astra ve Claude Code’da Opus 5.6 ile doğrulandı. Yeni oturumlarda model ayarını kontrol et. Bu talimat kendiliğinden model değiştirmez.
