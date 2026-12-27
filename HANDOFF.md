# Maxima Individual · Buradan devam et

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Son tamamlanan adım** — B6 [pilot planının](B6_PILOT.md) 7. adımı bitti. Bireysel Reading canlıda, tek sınav ve tek deneme hesabıyla gerçek telefonda baştan sona çalıştı (Claude Code, 27 Aralık 2026).

**Kullanıcı kararı · 27 Aralık 2026** — Şimdilik pilota kimse alınmayacak, okul öğrencileri okul tarafında kalacak. 8. adım (katılımcılar) bekliyor. Yeni hak tanımlama.

**Sıradaki iş** — Codex'in salt okunur kontrolü, aşağıda. Bulgular kullanıcıya raporlanır, düzeltmeye kullanıcının talimatıyla geçilir.

## Canlı durum

| Parça | Sürüm | Önceki sürüm |
|---|---|---|
| Web (`main`) | `854ae3e` | `342ab6b` |
| `submitReadingSecure`, `submitListeningSecure` | `342ab6b` | `2771159` |
| `selfStudyReading` | `342ab6b` | `0a36ef9` |
| `submitMockSecure` | `e36a638` | `79df4bc`, iki `MAXIMA_AI_WRITING_*` ayarıyla |
| Diğer 96 işlev | Karışık, 43 tanesinin kaynağı bilinmiyor | Toplu işlev yayını yapma |

- Pilot anahtarı açık, izinli tek sınav Padel. Hak yalnızca deneme hesabında ve kullanıldı, yani şu an yeni sınav başlatabilecek kimse yok. Ödeme kapalı.
- Kapatmak için Firebase konsolunda `selfStudySettings/readingPilot` belgesinin `enabled` değeri `false` yapılır.
- Pilot hesapları kalıcı silinmez, gerekirse arşivlenir. Canlıdaki silme işlevleri yeni kayıtları tanımıyor.

## Codex kontrolü

Kapsam `cc0fbf0..854ae3e`. Yalnızca oku. Sahiplik alma, dosya değiştirme, yayın yapma, canlı veriye bağlanma. Bulguları önem sırasıyla, dosya ve satır göstererek yaz.

1. **Sunucu akışı** — `functions/lib/selfStudyReading.js`, `selfStudyAccess.js`, `selfStudyContent.js`. Tek hak, süre sonu, sekme devri, iade ve bunların yarışları.
2. **Cihazdaki oturum** — `src/services/individualReadingSession.js`, `src/hooks/useIndividualReading.js`. Cevap kaybı, iki sekme, kopan bağlantı.
3. **Ortak Reading ekranı** — `src/components/reading/ReadingExam.jsx`, `src/pages/DoReading.jsx`, `src/pages/DoSelfStudyReading.jsx`. Okul davranışı değişmiş mi?
4. **Puanlama** — `functions/lib/grading.js`, `src/services/ieltsObjectiveScoring.js`, öğretmen ve öğrenci panelleri, `src/pages/DoMockTest.jsx`. İ/ı kuralı Reading ve Listening'de aynı mı, Vocabulary ayrı mı kalmış?
5. **Yönetici iadesi** — `src/components/reading/SelfStudyReadingAttempts.jsx`. Yetki, gizlilik, çift iade.
6. **Boş ekran koruması** — `src/services/lazyPage.js`, `src/components/PageLoadBoundary.jsx`. Yenileme döngüsü veya cevap kaybı riski.

## Açık işler

- **Deneme sınavı puanlaması.** Canlıda düzeltildi. Yeni sürümle canlıda henüz bir deneme sınavı teslim edilmedi. Eski puanlar değişmez, eski bir "İnsects" cevabı incelemede "Correct" görünürken puanı eski kalabilir.
- **Hesap silme işlevleri.** `permanentlyDeleteManagedUser` ve `getManagedUserDeletionPreview` güncellemesi ayrı yayın. Canlı kaynakları da `79df4bc`.
- **Küçük konular.** iPhone'da klavye açıkken süre görünmüyor. Writing kutuları iPhone'da sayfayı büyütebilir. İki şıklı soruda biri doğruyken inceleme "Wrong" yazıyor, puan doğru.
- **Denenmeyenler.** Android klavyesi, deneme sınavı ekranı tarayıcıda, canlıda yoğun kullanım, boş ekran koruması Safari'de.

**Doğrulama** — [Test durumu](TEST_STATUS.md) içinde son olarak 801/801 otomatik test ve web derlemesi kayıtlı. Deneme hesapları sadece demo projelerinde, canlıdaki bireysel deneme hesabı hariç. Erişim bilgileri ve gerçek soru metinlerini Git'e ekleme.

**Geri dönüş** — Yerel kayıtlar: boş ekran öncesi `dcab07c`, telefon düzeltmesi öncesi `b769ecb`, yönetici iadesi öncesi `b28a926`, B6 öncesi `48c6e61`, B5 öncesi `dfbad6c`, B4 öncesi `f57df9f`, B3 öncesi `cc0fbf0`, B2 öncesi `29ac0ad`, B1.1 öncesi `2e5b614`. Ortak ekrandan önceki web sürümü `79e90f1`. Aynı klasördeki yerel `individual/shared` dalında devam et. GitHub'daki ortak dal `0bc265d` kaydında kaldı, güncel çalışma yerelde. Git yedekleri üst dizindeki outputs içinde.

[Devir usulü](PROJECT_STATUS.md) · [Plan](PROJECT_PLAN.md) · [Pilot](B6_PILOT.md) · [Mimari](ARCHITECTURE.md) · [Değişiklikler](CHANGELOG.md)
