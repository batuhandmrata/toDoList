# Mod Display takip uygulaması

## Giriş ve Supabase yapılandırması

Uygulama çalışan girişini Netlify Function üzerinden doğrular. Frontend'e
Supabase Secret/service-role key eklenmez. `SUPABASE_ANON_KEY` için Supabase
Publishable key (`sb_publishable_...`) kullanın.

| Değişken | Kullanıldığı yer | Açıklama |
| --- | --- | --- |
| `SUPABASE_URL` | Netlify Build ve Functions; yerelde `.env` | Supabase proje URL'si |
| `SUPABASE_ANON_KEY` | Netlify Build ve Functions; yerelde `.env` | Publishable key; tarayıcı bundle'ında görünür olması normaldir |
| `MODDISPLAY_AUTH_EMAIL` | Yalnızca Netlify Functions; yerelde `.env` | Supabase Auth'taki ortak hesabın dahili e-posta adresi; Vite bunu frontend bundle'ına aktarmaz |

### Supabase Dashboard

1. Supabase projesinde **Authentication → Providers → Email** altında e-posta/şifre sağlayıcısının etkin olduğunu doğrulayın.
2. **Authentication → Users → Add user** ile yalnızca bu uygulamanın ortak kullanacağı bir Auth hesabı oluşturun. Çalışanların e-posta adreslerini kullanmayın; uygulamaya ait, çalışanlarla paylaşılmayan bir teknik adres belirleyin ve kullanıcıyı doğrulanmış olarak oluşturun.
3. Ortak giriş şifresini Supabase Dashboard'da belirleyin. Bu şifreyi kaynak koda, Git'e veya bir Vite değişkenine koymayın.
4. Hesabın e-posta adresini Netlify'daki `MODDISPLAY_AUTH_EMAIL` değişkenine girin. Uygulama giriş ekranında e-posta istemez; sunucu kullanıcı adı `moddisplay` değerini bu hesaba eşler.

E-posta adresi ayrı bir API yanıtı veya arayüz alanı olarak istemciye gönderilmez.
Supabase Auth access token'ı kendi standart kullanıcı claim'lerini içerir; bu
nedenle teknik adres kişisel çalışan adresi olmamalıdır.

### Netlify

Netlify **Project configuration → Environment variables** bölümünde yukarıdaki
üç değişkeni tanımlayın:

- `SUPABASE_URL` ve `SUPABASE_ANON_KEY`: Build ve Functions kapsamlarında.
- `MODDISPLAY_AUTH_EMAIL`: yalnızca Functions kapsamlarında.

Değişkenleri ekledikten veya güncelledikten sonra yeni deploy başlatın. Function
`netlify/functions/login.mjs` konumundadır. Hiçbir parola veya Secret/service-role
key Netlify Build ya da frontend yapılandırmasına eklenmemelidir.

### Yerel geliştirme ve test

1. `npm install` çalıştırın.
2. `.env.example` dosyasını `.env` olarak kopyalayın ve üç değişkeni yerel
   değerlerle doldurun. `.env` Git tarafından yok sayılır. `SUPABASE_ANON_KEY`
   alanına yalnızca Publishable key koyun.
3. `npx netlify-cli dev` çalıştırın. Giriş Function'ı bu komut üzerinden
   kullanılmalıdır; yalnızca `npm run dev` Vite sunucusu Netlify Function
   endpoint'ini sağlamaz.
4. Tarayıcıda Netlify Dev adresini açın. Oturum yokken giriş ekranı görünmeli;
   doğru ortak bilgilerle giriş yaptıktan sonra uygulama açılmalı; sayfayı
   yenileyince oturum korunmalı ve **Çıkış Yap** ile oturum kapatılmalıdır.

Function, Netlify tarafından sağlanan istemci IP'sine göre bir Function
instance'ında 15 dakikada en fazla 5 başarısız denemeye izin verir. Bu geçici
limit Function instance'ları arasında ortak sayaç değildir; Supabase Auth'ın
kendi hız sınırlaması da geçerlidir. Daha sıkı, bütün instance'lar arasında
atomik limit gerekiyorsa dağıtık bir rate-limit store/edge kuralı ayrıca
yapılandırılmalıdır.

## Sipariş, numune ve üretim geçmişi

Uygulama mevcut `public.orders`, `public.samples` ve
`public.production_logs` tablolarını kullanır. Şema oluşturmaz, tabloyu
silmez/yeniden adlandırmaz ve gerçek zamanlı abonelik açmaz. Sipariş ve numune
kayıtları ortak form/liste bileşenleriyle yönetilir; üretim geçmişi kayıt
detayında eklenir, görüntülenir ve düzenlenir. Arayüzde kalıcı silme işlemi
yoktur.

Siparişlerde üretim aşamaları birbirinden bağımsız seçilebilir. Sevkiyatlar
herhangi bir aşama ön koşulu olmadan kaydedilir; toplam geçmişten hesaplanır ve
fazla sevkiyat engellenmez. Tamamlama ve arşivleme sevkiyat miktarından
bağımsızdır. Üretim notları durum değişikliğinden bağımsızdır. Numuneler kendi
basit durum ve not akışını kullanmaya devam eder.
Siparişler ve Numuneler ekranlarındaki **Listeyi PDF / Yazdır** düğmesi,
o anda filtrelenmiş ve sıralanmış kayıtların özetini tek A4 sayfasına
sığdırır. Kayıt sayısı arttıkça yazılar küçülebilir.
Gerekli SQL sırası ve güvenli ön kontroller için `supabase/migrations/README.md`
dosyasına bakın.
Sipariş ve numune sorguları giriş yapmış Supabase istemcisiyle çalışır; veritabanı
izinleri ve satır düzeyi erişim Supabase RLS tarafından uygulanır.

Liste ve açık kayıt detayları, sayfayı yenilemeden 30 saniyede bir ve sekmeye
geri dönüldüğünde güncellenir. Yazılmakta olan bilgiler korunur; ilgili
düzenleme veya yükleme tamamlanana kadar detay güncellemesi bekler. Bağlantı
hatasında mevcut bilgiler korunur ve otomatik güncelleme yeniden denenir.

Bu ortamda oturum açmış kullanıcıyla yapılan `limit=0` kontrolleri beklenen
kolonların üçünü de doğruladı; kayıt satırları okunmadı. RLS politika
tanımlarının kendisi uygulama kodundan incelenemez. Dashboard'da şu sorguyla
politikaları ayrıca inceleyin:

```sql
select tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('orders', 'samples', 'production_logs')
order by tablename, policyname;
```

Her tablonun RLS durumunu ayrıca kontrol edin:

```sql
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('orders', 'samples', 'production_logs')
  and c.relkind = 'r'
order by c.relname;
```

Her tabloda RLS etkin olmalı; `anon`/`public` rolüne izin veren politikalar
bulunmamalı ve gereken işlemler `authenticated` rolüyle sınırlandırılmalıdır.
Policy sorgusu ve gerçek kayıt yazma testi deploy sonrası Supabase Dashboard'da
ayrıca doğrulanmalıdır. `production_logs` eklerken sipariş için yalnızca
`order_id`, numune için yalnızca `sample_id` gönderilir; `author_id` oturumdaki
Supabase kullanıcı kimliğidir.

Yerel geliştirme için `.env` dosyasını oluşturup `npx netlify-cli dev` ile
çalıştırın. Giriş ve veritabanı işlemleri Netlify Function ve Supabase oturumu
gerektirdiğinden yalnızca `npm run dev` yeterli değildir.

## Faz 2 migration ve Storage

Gelişmiş sipariş/numune özellikleri için
`supabase/migrations/20261209190000_phase2_schema.sql` dosyası oluşturulmuştur.
Dosya otomatik olarak çalıştırılmaz.

Supabase Dashboard → SQL Editor içinde migration dosyasının tamamını çalıştırın:

- `orders` ve `samples` tablolarına koli, palet, tamamlanma ve üç fotoğraf alanı eklenir.
- `production_logs` tablosuna soft-delete ve son düzenleme alanları eklenir.
- `order_materials` ve `sample_materials` tabloları oluşturulur.
- Private `mod-display-products` Storage bucket'ı ve authenticated-only Storage politikaları oluşturulur.
- Sipariş, numune, üretim geçmişi ve malzeme tablolarına sınırlı authenticated CRUD politikaları eklenir.
- Mevcut kolon ve değerler değiştirilmez; `IF NOT EXISTS`/politikası kontrolü geriye dönük uyumlu çalışır.

Migration uygulanmadan fotoğraf yükleme, yeni kolonlar, malzeme tabloları, soft-delete
ve kalıcı silme özellikleri çalışmaz veya gerekli alan hatası döndürür. UI işlemi
başarılı mesajıyla kandırmaz.
