# Maxima Individual · Buradan devam et

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Son tamamlanan adım** — Codex canlıdaki kodu salt okunur inceledi, Claude Code bulguları kodda doğrulayıp yerelde düzeltti, Codex değişikliği iki tur daha okudu (28 Aralık 2026). Düzeltmeler kullanıcı onayıyla canlıda (`61fd8e0`).

**Kullanıcı kararı · 27 Aralık 2026** — Şimdilik pilota kimse alınmayacak, okul öğrencileri okul tarafında kalacak. 8. adım (katılımcılar) bekliyor. Yeni hak tanımlama.

**Sıradaki iş** — Bekleyen zorunlu iş yok. Hesap silme yayını 28 Aralık 2026'da durduruldu, nedeni açık işlerde. Pilota katılımcı alınmadan önce Padel sınavının yeni içerik denetiminden geçtiği görülmeli.

## Canlı durum

| Parça | Sürüm | Önceki sürüm |
|---|---|---|
| Web (`main`) | `61fd8e0` | `854ae3e` |
| `submitReadingSecure`, `submitListeningSecure` | `342ab6b` | `2771159` |
| `selfStudyReading` | `61fd8e0` | `342ab6b` |
| `submitMockSecure` | `e36a638` | `79df4bc`, iki `MAXIMA_AI_WRITING_*` ayarıyla |
| Diğer 96 işlev | Karışık, 43 tanesinin kaynağı bilinmiyor | Toplu işlev yayını yapma |

- Pilot anahtarı açık, izinli tek sınav Padel. Hak yalnızca deneme hesabında ve kullanıldı, yani şu an yeni sınav başlatabilecek kimse yok. Ödeme kapalı.
- Kapatmak için Firebase konsolunda `selfStudySettings/readingPilot` belgesinin `enabled` değeri `false` yapılır.
- Pilot hesapları kalıcı silinmez, gerekirse arşivlenir. Canlıda kalıcı silme zaten durdurulmuş, deneyen yönetici hata alır.

## Codex incelemesi · 28 Aralık 2026

Kapsam `cc0fbf0..854ae3e`. Sekiz bulgu ve iki risk geldi, hepsi kodda doğrulandı. Tek hak, çift iade, sekme sürümü, pilotu kapatma, İ/ı kuralı ve boş ekran korumasında sorun bulunmadı.

- **Düzeltildi:** uygulama içinde sayfadan çıkınca kaydedilmemiş son cevap, geç yanıtla geri alınan süre, eksik içerikte harcanan hak, salt okunur sekmede görünmeyen cihaz cevapları, yetki kalkınca ekranda kalan yönetici listesi, sessizce kesilen uzun not, deneme sınavı incelemesinde kabul edilen diğer cevaplar, öğretmen analizinde kısa cevap ve iki şıklı soru sayımı.
- **Bilerek değişmedi:** süre sonundaki 2,5 saniyelik pay (Codex de katıldı). Eski 18.000 karakter üstü not yedeği dönüştürülmüyor, böyle bir kayıt yok.
- Bireysel içerik denetimi `matchingInformation` cevabını puanlayıcıyla aynı biçimde, birebir karşılaştırır.

## Açık işler

- **Deneme sınavı puanlaması.** Canlıda düzeltildi. Yeni sürümle canlıda henüz bir deneme sınavı teslim edilmedi. Eski puanlar değişmez, eski bir "İnsects" cevabı incelemede "Correct" görünürken puanı eski kalabilir.
- **Hesap silme işlevleri yayınlanmadı.** Kalıcı silme [bilerek durdurulmuş](functions/lib/p0bG1AuthorityLease.js): `QUARANTINED_OPERATIONS`, `permanentlyDeleteManagedUser` çağrısını bireysel hesaplar dahil herkes için `failed-precondition` ile reddediyor, hiçbir kayda dokunmuyor. Aynı koruma canlı kaynakta (`79df4bc`) ve `61fd8e0` kaydında var, STEP837 testi bunu şart koşuyor. Yani `61fd8e0` yayını silmeyi çalıştırmazdı. Açmadan önce iki iş gerekir, ikisi de kullanıcı kararı ister:
  1. Silme, `teacherAcademicIndex` kaydını koruyacak biçimde güvenli hale getirilmeli ya da bireysel hesaplar için bu kayda hiç dokunmayan ayrı bir yol yazılmalı. Koruma tek başına kaldırılmaz.
  2. Silinecek kayıtların listesi, profil `permanentDeleteInProgress` ile kilitlenmeden önce okunuyor. Arada başlayan deneme geride kalıyor: `selfStudyAttempts`, `selfStudyReadingSlots` ve `selfStudyReadingSources`. Önce kilitle, sonra listele.
  Silme listesi dört bireysel koleksiyonu da kapsıyor. İki işlev Writing ayarlarını taşır, yayında [deneme sınavı işlevinin yolu](B6_PILOT.md) kullanılır.
- **Denenmeyenler.** Android klavyesi, deneme sınavı ekranı tarayıcıda, canlıda yoğun kullanım, boş ekran koruması Safari'de. Yeni düzeltmelerden öğretmen ekranı, salt okunur sekme düğmesi, yetkisi kalkan yönetici ve Listening sayacı tarayıcıda denenmedi.

**Doğrulama** — [Test durumu](TEST_STATUS.md) içinde son olarak 814/814 otomatik test ve web derlemesi kayıtlı. Deneme hesapları sadece demo projelerinde, canlıdaki bireysel deneme hesabı hariç. Erişim bilgileri ve gerçek soru metinlerini Git'e ekleme.

**Geri dönüş** — Yerel kayıtlar: inceleme düzeltmeleri öncesi `1cb1b2c`, boş ekran öncesi `dcab07c`, telefon düzeltmesi öncesi `b769ecb`, yönetici iadesi öncesi `b28a926`, B6 öncesi `48c6e61`, B5 öncesi `dfbad6c`, B4 öncesi `f57df9f`, B3 öncesi `cc0fbf0`, B2 öncesi `29ac0ad`, B1.1 öncesi `2e5b614`. Ortak ekrandan önceki web sürümü `79e90f1`. Aynı klasördeki yerel `individual/shared` dalında devam et. GitHub'daki ortak dal `0bc265d` kaydında kaldı, güncel çalışma yerelde. Git yedekleri üst dizindeki outputs içinde.

[Devir usulü](PROJECT_STATUS.md) · [Plan](PROJECT_PLAN.md) · [Pilot](B6_PILOT.md) · [Mimari](ARCHITECTURE.md) · [Değişiklikler](CHANGELOG.md)
