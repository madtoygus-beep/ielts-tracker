# Maxima Individual · Buradan devam et

**Yayın sınırı** — Kullanıcı ilgili sürümü ve hedefi açıkça onaylamadan yayın yapma. “Devam”, test başarısı, kota devri ve eski yayın onayları izin sayılmaz. Bu kural Firebase, Vercel, üretime geri dönüş ve yayın tetikleyen Git gönderimleri için de geçerli. Onaysız çalışmayı yerel tut.

**Son tamamlanan adım** — Codex canlıdaki kodu salt okunur inceledi, Claude Code bulguları kodda doğrulayıp yerelde düzeltti, Codex değişikliği iki tur daha okudu (28 Aralık 2026). Düzeltmeler kullanıcı onayıyla canlıda (`61fd8e0`).

**Kullanıcı kararı · 27 Aralık 2026** — Şimdilik pilota kimse alınmayacak, okul öğrencileri okul tarafında kalacak. 8. adım (katılımcılar) bekliyor. Yeni hak tanımlama.

**Sıradaki iş** — Bekleyen zorunlu iş yok. Bireysel hesap silme yolu Codex'in iki tur okumasından sonra canlıya alındı (`f78f6b6`), canlıda gerçek bir silmeyle denenmedi. Padel sınavı canlıdaki içerik denetiminden geçti (28 Aralık 2026), pilota katılımcı almanın önünde bilinen teknik engel yok, karar kullanıcının.

## Canlı durum

| Parça | Sürüm | Önceki sürüm |
|---|---|---|
| Web (`main`) | `b8385e4` | `61fd8e0` |
| `submitReadingSecure` | `b8385e4` | `342ab6b` |
| `submitListeningSecure` | `342ab6b` | `2771159` |
| `selfStudyReading` | `b8385e4` | `61fd8e0` |
| `submitMockSecure` | `b8385e4` | `e36a638`, iki `MAXIMA_AI_WRITING_*` ayarıyla |
| `permanentlyDeleteManagedUser`, `getManagedUserDeletionPreview` | `f78f6b6` | `79df4bc`, iki `MAXIMA_AI_WRITING_*` ayarıyla |
| `restoreManagedUser` | `f78f6b6` | 24 Ekim 2026 yayını, en yakın kayıt `b9a1d6a` |
| Diğer 93 işlev | Karışık, 42 tanesinin kaynağı bilinmiyor | Toplu işlev yayını yapma |

- Pilot anahtarı açık, izinli tek sınav Padel. Hak yalnızca deneme hesabında ve kullanıldı, yani şu an yeni sınav başlatabilecek kimse yok. Ödeme kapalı.
- Kapatmak için Firebase konsolunda `selfStudySettings/readingPilot` belgesinin `enabled` değeri `false` yapılır.
- Pilot hesapları kalıcı silinmez, gerekirse arşivlenir. Bireysel hesapta kalıcı silme artık canlıda çalışır ve geri alınamaz. Okul hesaplarında durdurulmuş.

## Codex incelemesi · 28 Aralık 2026

Kapsam `cc0fbf0..854ae3e`. Sekiz bulgu ve iki risk geldi, hepsi kodda doğrulandı. Tek hak, çift iade, sekme sürümü, pilotu kapatma, İ/ı kuralı ve boş ekran korumasında sorun bulunmadı.

- **Düzeltildi:** uygulama içinde sayfadan çıkınca kaydedilmemiş son cevap, geç yanıtla geri alınan süre, eksik içerikte harcanan hak, salt okunur sekmede görünmeyen cihaz cevapları, yetki kalkınca ekranda kalan yönetici listesi, sessizce kesilen uzun not, deneme sınavı incelemesinde kabul edilen diğer cevaplar, öğretmen analizinde kısa cevap ve iki şıklı soru sayımı.
- **Bilerek değişmedi:** süre sonundaki 2,5 saniyelik pay (Codex de katıldı). Eski 18.000 karakter üstü not yedeği dönüştürülmüyor, böyle bir kayıt yok.
- Bireysel içerik denetimi `matchingInformation` cevabını puanlayıcıyla aynı biçimde, birebir karşılaştırır.

## Açık işler

- **Deneme sınavı puanlaması.** Canlıda düzeltildi. Yeni sürümle canlıda henüz bir deneme sınavı teslim edilmedi. Eski puanlar değişmez, eski bir "İnsects" cevabı incelemede "Correct" görünürken puanı eski kalabilir.
- **Bireysel hesap silme canlıda.** `permanentlyDeleteManagedUser` artık yalnızca bireysel öğrenci (`role: student`, `accountType: individual`, `schoolId: __individual__`) için ayrı bir yola giriyor: `permanentlyDeleteSelfStudyLearner`.
  - Önce profil işlem içinde kilitleniyor, silinecekler sonra listeleniyor. Araya giren sınav başlatma ya listeye giriyor ya reddediliyor.
  - Okul belgelerine hiç yazmıyor. Hesapta okul kaydı, sınıf, öğretmen, mesaj, materyal, Mock erişimi veya kullanıcıya ait herhangi bir Storage dosyası varsa silmeden reddediyor.
  - Profil en son siliniyor. Yarıda kesilirse hesap kilitli kalıyor ve silme tekrarlanabiliyor. `restoreManagedUser` bireysel hesapta kilidi transaction içinde okuyor: başlamış silmeyi geri alamıyor, silinmiş profili yeniden oluşturamıyor.
  - Okul öğrencisi ve öğretmen için [G1 koruması](functions/lib/p0bG1AuthorityLease.js) aynı kaldı, kalıcı silme onlarda hâlâ durdurulmuş. Koruma dosyası ve STEP837 testi değişmedi.
  - Yayın: 28 Aralık 2026, 16.19 ve 16.21, kullanıcı onayıyla `f78f6b6` kaydından. Önce `restoreManagedUser` (ayar dosyası olmadan), sonra iki silme işlevi (Writing ayarlarıyla). İki `MAXIMA_AI_WRITING_*` ayarı `true` kaldı, diğer 97 işlev değişmedi, hepsi çalışır durumda, oturumsuz çağrılar 401. Günlükler work dizininde b6-deploy-restoreManagedUser.log ve b6-deploy-deletion.log.
  - **Canlıda bireysel silme artık gerçek ve geri alınamaz.** Canlıda henüz hiç hesap silinmedi veya geri yüklenmedi.
  - Yayından önce tek okulun `classWriteGate` belgesi salt okunur doğrulandı: açık, sürümü ve şeması uyumlu. `restoreManagedUser` için `maxInstances` 20 iken platform varsayılanına döndü, davranışı değiştirmez. Önceki canlı sürümü bir kayda birebir eşleşmedi, geri dönüş kaynağı `b9a1d6a`. İki silme işlevininki `79df4bc` ve Writing ayarları.
  - Bilinen, engel olmayan sınırlar: önizleme okul bağı olan hesabı da sayıyor, asıl silme reddediyor. Cihazda gönderilmemiş cevap taslağı tarayıcıda kalabilir. Silmeyle tam aynı anda yapılan arşivleme içeriksiz bir arşiv kaydı bırakabilir.
- **Padel'de kabul edilen yazılışlar.** Kullanıcı isteğiyle 28 Aralık 2026'da canlıdaki bireysel kopyaya 6. soru için "the plants" eklendi, başka alan değişmedi. Aynı gün okuldaki asıl sınava da (`readings`) aynı iki yazılış eklendi.
  - 5. soruya "35,000,000" da eklendi. Alan metin değil listedir (`["35,000,000"]`), çünkü metin virgülden bölünür ve "35" yazan puan alırdı.
  - **Geri dönüşte sıra önemli:** `selfStudyReading` veya web `b8385e4` öncesine alınacaksa önce Padel'deki bu liste boş metne çevrilmeli. Eski kod listeyi virgülden böler.
  - **Okulda da canlıda.** Kullanıcı onayıyla `b8385e4` sürümünden `submitReadingSecure` ve `submitMockSecure` yayınlandı (28 Aralık 2026, 19.04-19.06), ardından okul kaydının 5. sorusuna `["35,000,000"]` listesi yazıldı. Bu iki işlev `b8385e4` öncesine alınacaksa önce okul kaydındaki liste de boş metne çevrilmeli. Günlükler work dizininde b6-deploy-submitReadingSecure-num.log ve b6-deploy-submitMockSecure-num.log.
  - Öğretmen ekranında bu kutu elle değiştirilirse liste metne döner ve "35" kabul edilir. Kutuya dokunulmadan yapılan kayıt listeyi korur.
- **Denenmeyenler.** Android klavyesi, deneme sınavı ekranı tarayıcıda, canlıda yoğun kullanım, boş ekran koruması Safari'de. Yeni düzeltmelerden öğretmen ekranı, salt okunur sekme düğmesi, yetkisi kalkan yönetici ve Listening sayacı tarayıcıda denenmedi.

**Doğrulama** — [Test durumu](TEST_STATUS.md) içinde son olarak 822/822 otomatik test ve web derlemesi kayıtlı. Deneme hesapları sadece demo projelerinde, canlıdaki bireysel deneme hesabı hariç. Erişim bilgileri ve gerçek soru metinlerini Git'e ekleme.

**Geri dönüş** — Yerel kayıtlar: inceleme düzeltmeleri öncesi `1cb1b2c`, boş ekran öncesi `dcab07c`, telefon düzeltmesi öncesi `b769ecb`, yönetici iadesi öncesi `b28a926`, B6 öncesi `48c6e61`, B5 öncesi `dfbad6c`, B4 öncesi `f57df9f`, B3 öncesi `cc0fbf0`, B2 öncesi `29ac0ad`, B1.1 öncesi `2e5b614`. Ortak ekrandan önceki web sürümü `79e90f1`. Aynı klasördeki yerel `individual/shared` dalında devam et. GitHub'daki ortak dal `0bc265d` kaydında kaldı, güncel çalışma yerelde. Git yedekleri üst dizindeki outputs içinde.

[Devir usulü](PROJECT_STATUS.md) · [Plan](PROJECT_PLAN.md) · [Pilot](B6_PILOT.md) · [Mimari](ARCHITECTURE.md) · [Değişiklikler](CHANGELOG.md)
