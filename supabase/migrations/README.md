# Supabase migration

`20261209190000_phase2_schema.sql` exists olarak eklenmiştir ancak bu dosya
otomatik olarak canlı Supabase veritabanına uygulanmaz. Dashboard → SQL Editor
sayfasından dosyanın içeriğini çalıştırmanız gerekir.

Migration şunları ekler:

- `orders` ve `samples` için koli, palet, tamamlanma ve fotoğraf alanları
- `production_logs` için düzenleme ve soft-delete alanları
- ayrı `order_materials` ve `sample_materials` tabloları
- private `mod-display-products` Storage bucket'ı
- authenticated kullanıcılar için RLS politika kontrolleri

Secret/service-role key migration için kullanılmamalıdır.

## Canlı Akış

Mevcut üretim migration'ları uygulandıktan sonra
`20261217170000_live_activity.sql` dosyasının tamamını Supabase SQL Editor'da
bir kez çalıştırın. Bu işlem otomatik yapılmaz. Migration mevcut satırları
değiştirmez; yeni olay tablosu, RLS politikası, indeksler ve tetikleyiciler
ekler. Uygulama yalnızca giriş yapmış kullanıcıların görebildiği kayıtları
gösterir. Eski üretim ve sevk kayıtları ile mevcut kayıtların oluşturulma
tarihleri kullanılır; migration öncesinde kaydedilmemiş eski değerler
geriye dönük oluşturulamaz. Oluşturulma kartındaki miktar kaydın güncel
miktarıdır. Son 15 sınırı yalnızca görüntülemeye uygulanır. Bir kayıt veya
sevkiyat bilerek kalıcı silinirse ilişkili yeni olayları da silinir;
arşivleme ve tamamlama geçmişi silmez.

## Müşteri tarafından tedarik edilen malzemeler

Sipariş malzemelerinde müşteri tedariki işaretini kullanmak için
`20261212222000_customer_supplied_materials.sql` dosyasının tamamını Supabase
SQL Editor'da çalıştırın. Migration mevcut satırları korur ve RLS politikalarını
değiştirmez. Dosyanın depoda bulunması canlı veritabanına uygulandığı anlamına
gelmez.

Ardından `20261212231500_customer_material_receipt.sql` dosyasını çalıştırın.
Bu migration müşteri tedarikli malzemelerde sipariş verilmeden teslim alındı
işaretlenmesine izin verir; mevcut kayıtları ve RLS politikalarını değiştirmez.

Son olarak `20261212233000_flexible_order_tracking.sql` dosyasını çalıştırın.
Mevcut aşama adetlerini ve sevkiyat geçmişini korur; sevkiyat ve tamamlanmayı
aşama adetlerinden bağımsız hale getirir ve çoklu sipariş aşamalarını ekler.

Ardından `20261213180000_stock_and_order_delete.sql` dosyası, stok işaretinin
tedarik durumundan bağımsız kullanılmasını ve sevkiyatlı siparişlerin mevcut
silme yetkileriyle silinebilmesini sağlar. Kayıtları veya RLS politikalarını
değiştirmez.

PDF ve teknik belge ekleri için hedefli migration:

- `20261212165000_attachment_security_and_storage.sql`

Bu migration `record_attachments` şemasını ve private
`mod-display-documents` bucket'ını doğrular, Storage ve tablo RLS
politikalarını kullanıcı klasörü ile sınırlar.

Canlı ortamda migration öncesi salt okunur durum sorguları için
`../attachment_diagnostics.sql` dosyasını Supabase SQL Editor'da çalıştırın.

## Sipariş üretim ve sevkiyat bütünlüğü

Önkoşul: mevcut `orders`, `samples` ve `production_logs` tabloları ve önceki
temel şema migration'ları bulunmalıdır. Bu migration önceki
`20261212193000_simple_production_quantities.sql` dosyasını gerektirmez.
Yeni düzeltmeden sonra eski üretim migration'larını çalıştırmayın.

1. Önce mevcut durumları ve tamamlanma işaretlerini inceleyin.
2. `20261212200000_production_integrity.sql` dosyasının tamamını çalıştırın.
   Migration tekrar çalıştırılabilir; tutarsız adet veya sevkiyat varsa
   veri silmeden hata verip tüm işlemi geri alır. Eksikleri tahmin ederek
   düzeltmez. Eski tam sevk durumunun sevkiyatla desteklenmediği siparişler
   `Sevke Hazır` durumuna alınır; önceki tamamlanma bilgisi üretim notu olarak
   saklanır ve tamamlanma tarihi silinmez.
3. Migration tamamlandıktan sonra tanılama sorgularını tekrar çalıştırın ve
   giriş yapılmış bir oturumla test edin. SQL dosyasının depoda bulunması
   Supabase'e uygulandığı anlamına gelmez.

Sevkiyatlar mevcut `production_logs` tablosunda tutulur. `orders.shipped_qty`
yalnızca kayıtlardan tetikleyiciyle hesaplanan uyumluluk alanıdır; kullanıcı
tarafından bağımsız düzenlenmez. Yetkiler mevcut RLS politikalarına tabidir.
