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

PDF ve teknik belge ekleri için hedefli migration:

- `20261212165000_attachment_security_and_storage.sql`

Bu migration `record_attachments` şemasını ve private
`mod-display-documents` bucket'ını doğrular, Storage ve tablo RLS
politikalarını kullanıcı klasörü ile sınırlar.

Canlı ortamda migration öncesi salt okunur durum sorguları için
`../attachment_diagnostics.sql` dosyasını Supabase SQL Editor'da çalıştırın.
