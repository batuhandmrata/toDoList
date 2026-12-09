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
