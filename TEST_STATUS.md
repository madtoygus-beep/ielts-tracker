# Maxima Individual · Test durumu

## Kurumsal referans

`79e90f1` sürümünde 87 dosyada 737 test geçti. Web derlemesi başarılıydı. Bu geçmiş sonuç sonraki değişiklikler için garanti oluşturmaz.

## Doğrulama yöntemi

- B0 için `node --test tools/handoff.test.mjs` geçici Git kopyalarında çalışır. Firebase, canlı kullanıcı, ağ veya npm bağımlılığı gerekmez.
- `npm test` Firestore ve Storage emülatörlerini `firebase.test.json` ile ayrı bir demo projesinde çalıştırır. Node 24 ve uyumlu Java gerekir. `npm run build` web derlemesidir. Normal geliştirme yapılandırması canlı projeye bağlanabilir. Veri yazan tarayıcı denemeleri sadece izole demo ortamında yapılır.
- B1 ve Reading pilotu henüz çalıştırılmadı. [On kabul senaryosu](PROJECT_PLAN.md) her iki hesap türü ve pilot ayarlarıyla doğrulanacak.
- Yeni kayıt için tarih, aşama, çalıştırılan komut, denenmiş sürüm, geçen ve kalan testler ile engelleri yaz. Gizli değerler veya gerçek öğrenci bilgileri ekleme.

## B0 · 27 Aralık 2026

- `npm test` yeniden çalıştırıldı. Kurumsal referansla aynı uygulama kodunda 87 dosyada 737/737 geçti. Emülatörler kapandı.
- `node --test tools/handoff.test.mjs` ile 4/4 geçti. İki yönde devir, geçersiz sahiplik, iki aracın aynı anda başlaması, ana dal uyarısı ve belge bağlantıları sınandı. Bunlar geçici Git kopyalarında komut düzeyinde yapılan testlerdir. Gerçek kota tüketilmedi.

## B0 · Yedekten geri yükleme

Git arşivinden ayrı dizinlerde `0bc265d` ve `79e90f1` geri alındı. İki kopyada Git bütünlüğü kontrol edildi. Mevcut yerel bağımlılıklarla `npm run build` iki kez başarılı oldu ve iki dist dizininin içerikleri aynı çıktı. Devir notu güncellemesinden sonra 4/4 devir testi geçti.
