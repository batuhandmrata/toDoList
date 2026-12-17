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
| `SUPABASE_SERVICE_ROLE_KEY` | Netlify Functions; yerelde `.env` | Siteden yedek almak için sunucu tarafı Supabase Secret veya eski service-role anahtarı |
| `BACKUP_ADMIN_PASSWORD` | Netlify Functions; yerelde `.env` | Yedek yönetimi için normal girişten farklı, en az 12 karakterli gizli şifre |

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
beş değişkeni tanımlayın:

- `SUPABASE_URL` ve `SUPABASE_ANON_KEY`: Build ve Functions kapsamlarında.
- `MODDISPLAY_AUTH_EMAIL`: yalnızca Functions kapsamlarında.
- `SUPABASE_SERVICE_ROLE_KEY`: mümkünse yalnızca Functions kapsamında. Supabase
  Dashboard'daki proje **Settings → API Keys** bölümünden Secret key'i alın
  (eski projelerde service-role key de kullanılabilir). Anahtarı sadece
  Netlify'a girin; Git'e, sohbete veya istemci koduna koymayın. RLS'yi aşar.
- `BACKUP_ADMIN_PASSWORD`: mümkünse yalnızca Functions kapsamında. Normal
  kullanıcı şifresinden **farklı**, uzun ve rastgele bir şifre belirleyin.
  Normal şifre Supabase tarafından saklandığı için uygulama iki şifrenin
  farklılığını otomatik olarak karşılaştıramaz; bunu yönetici sağlamalıdır.

Değişkenleri ekledikten veya güncelledikten sonra yeni deploy başlatın. Function
ortam değişkeni kapsamı seçimi planınızda yoksa (Netlify Free gibi), değişken
tüm kapsamlarda bulunur ve build betikleri de anahtarı okuyabilir. Bu durumda
build/deploy yetkilerini ve bağımlılıkları kısıtlayın. Mevcut Vite yapılandırması
bu anahtarı frontend bundle'ına aktarmaz. Kapsam seçimi varsa yalnızca Functions
seçerek build ortamına da açmayın.

### Yerel geliştirme ve test

1. `npm install` çalıştırın.
2. `.env.example` dosyasını `.env` olarak kopyalayın ve değişkenleri yerel
   değerlerle doldurun. Secret key ve yönetici şifresi yalnızca yedekleme
   özelliği için gereklidir.
   `.env` Git tarafından yok sayılır. `SUPABASE_ANON_KEY` alanına yalnızca
   Publishable key koyun.
3. `npx netlify-cli dev` çalıştırın. Giriş Function'ı bu komut üzerinden
   kullanılmalıdır; yalnızca `npm run dev` Vite sunucusu Netlify Function
   endpoint'ini sağlamaz.
4. Tarayıcıda Netlify Dev adresini açın. Oturum yokken giriş ekranı görünmeli;
   doğru ortak bilgilerle giriş yaptıktan sonra uygulama açılmalı; sayfayı
   yenileyince oturum korunmalı ve **Çıkış Yap** ile oturum kapatılmalıdır.

Yönetici ve yedek testleri izole, geçici bir PostgreSQL örneği ve sahte
Storage yanıtları kullanır; canlı projeye bağlanmaz:

```powershell
node --test netlify\admin.test.mjs netlify\admin-database.test.mjs netlify\backup.test.mjs src\utils\recordBackup.test.js
```

Normal giriş Function'ı, Netlify tarafından sağlanan istemci IP'sine göre bir Function
instance'ında 15 dakikada en fazla 5 başarısız denemeye izin verir. Bu geçici
limit Function instance'ları arasında ortak sayaç değildir; Supabase Auth'ın
kendi hız sınırlaması da geçerlidir. Daha sıkı, bütün instance'lar arasında
atomik limit gerekiyorsa dağıtık bir rate-limit store/edge kuralı ayrıca
yapılandırılmalıdır. Ayrı yönetici girişinin deneme sınırı ise yeni
migration'daki veritabanı kaydıyla Function instance'ları arasında paylaşılır.

## Sipariş, numune ve üretim geçmişi

### Veritabanı ve dosyaları bilgisayara yedekleme

Supabase Free planında, düzenli otomatik veritabanı yedeği olduğu
varsayılmamalıdır. Veritabanı yedekleri fotoğraf ve PDF dosyalarının
içeriğini de kapsamaz. Güvenli bir kopya için **hem veritabanını hem Storage
dosyalarını** site dışına almak gerekir. GitHub deposu canlı sipariş verilerini
ve yüklenen dosyaları içermez.

#### Siteden sipariş ve numune yedeği

Önce aşağıdaki izole test planını tamamlayın. Yalnızca test projesinde
`supabase/migrations/20261216110000_backup_admin.sql` migration dosyasını
uygulayın ve test Netlify ortamında `SUPABASE_SERVICE_ROLE_KEY` ve
`BACKUP_ADMIN_PASSWORD` tanımlayın. Canlı projeye migration veya deploy
uygulamak ayrı bir geçiş kararı gerektirir. Migration uygulanmamışsa yönetici
girişi ve yedek API'si güvenlik nedeniyle çalışmaz.

Siteye normal şekilde giriş yapın, **Yönetici Girişi** ile ayrı şifreyi girin
ve **Yedek al** düğmesini kullanın. Tüm cihazlarda veri girişini durdurduğunuzu
onaylayın, **Klasör seç ve yedekle** düğmesine basıp klasörü seçin. Sayfayı
işlem bitene kadar açık bırakın.
Klasör seçimi için HTTPS üzerinde güncel Chrome veya Edge gibi
`showDirectoryPicker` destekleyen bir tarayıcı gerekir; desteklemeyen
tarayıcılarda işlem yapılamaz.

Seçtiğiniz klasörün altında yeni bir yedek klasörü açılır. `veriler`
klasöründeki JSON dosyaları aşağıdaki altı tablonun satırlarını; `dosyalar`
klasörü bu iki uygulama bucket'ındaki kayıtsız nesneler dahil güncel nesneleri
içerir. `BASARILI.json` dosyası, satır sayıları ile orijinal dosya yolları ve
yerel dosya adları arasındaki eşleşmeyi ve yeni yedeklerde SHA-256 özetlerini
tutar. Yeni envanter bucket bilgilerini ve Storage listeleme API'sinin döndürdüğü
nesne metaverilerini de kaydeder. Tablolar ve dosya envanteri tekrar okunup
karşılaştırılır; değişiklik görülürse yedek tamamlanmaz. **BASARILI.json
olmayan klasör eksik yedektir; tek başına dosyanın bulunması ise yedeğin
geçerli olduğunu kanıtlamaz.** Kesinti durumunda işaret dosyası da eksik
kalabilir; yedeği yönetici ekranındaki **Geri yükle** incelemesinden geçirin.
Özetler kazara bozulmaları tespit etmeye yardımcı olur; yedeğin
kaynağının doğruluğunu veya güvenli geri yüklenebilirliğini kanıtlamaz.

Yedekleme yalnızca normal oturuma ek olarak yönetici girişi yapanlara açıktır;
her API isteğinde sunucuda yetki kontrol edilir. Yönetici oturumu 30 dakika
sürer, normal oturuma bağlıdır ve **Yönetici Modundan Çık** ile kapatılabilir.
Girişler IP başına 15 dakikada beş denemeyle sınırlıdır. Sunucudaki gizli
anahtar ve yönetici şifresi tarayıcıya gönderilmez. Dosya parçaları yetkili
sunucu üzerinden aktarılır; geçici Storage adresleri tarayıcıya verilmez.

**Geri yükle** şimdilik yalnızca site yedeğinin tarihini, sayılarını ve
dosyalarını inceler; herhangi bir veriyi değiştirmez. Yeni yedeklerin
özetlerini de karşılaştırır; eski biçimde özet bulunmadığından içerik
bütünlüğü doğrulanamaz. Güvenli otomatik geri alma henüz uygulanmadığı için
geri yükleme devre dışıdır ve işlem öncesi otomatik yedek alınmaz.

#### Site yedeğinin kapsamı ve sınırları

| Tablo | Uygulamadaki içerik |
| --- | --- |
| `orders` | Siparişler, notlar, miktar ve durum alanları, üç fotoğraf yolu |
| `samples` | Numuneler, notlar ve üç fotoğraf yolu |
| `production_logs` | Üretim geçmişi, üretim notları ve sevkiyat kayıtları |
| `order_materials` | Sipariş malzeme satırları |
| `sample_materials` | Numune malzeme satırları |
| `record_attachments` | Sipariş/numune eklerinin bağlantıları, dosya yolları ve metaverileri |

`mod-display-products` fotoğrafları, `mod-display-documents` ek PDF ve teknik
belgeleri içerir. Kodda tanımlı bu iki bucket'ın yalnızca kayıtlara bağlı
olanları değil, listelenebilen tüm **güncel** nesneleri yedeklenir. Canlı
ortamda kod dışında başka uygulama tablosu veya bucket olup olmadığı
doğrulanmış değildir. Storage geçmiş sürümleri, Auth kullanıcıları, veritabanı
şeması/RLS, tüm Storage sahiplik ve özel metaveri bilgileri ile Supabase ve
Netlify ayarlarının tamamı bu site yedeğiyle garanti edilmez.

Önceki site yedekleri incelenebilir ama tüm bucket envanterini ve bazılarında
bütünlük özetlerini içermez; bu eksikleri sonradan oluşturulmuş saymayın.
Storage'ın `listV2` API'si ve indirilen nesnelerin doğruluğu gerçek proje
sürümünde henüz test edilmemiştir; desteklenmezse işlem hata verir. Güvenli
aktarılamayan özel karakterli/yol bileşenli nesne adlarında da işlem durur,
başarı işareti yazılmaz. Dosya listesinde kimlik, değişiklik zamanı, boyut
ve ETag bulunmalı; indirilen sürümün ETag'i envanterle uyuşmalıdır. Bunlar
sağlanmazsa yedek tamamlanmaz; aşağıdaki yönetici aracını kullanın. API kontrolleri
atomik snapshot veya mutlak bütünlük garantisi değildir: yedek boyunca tüm
cihazlarda yazma ve dosya işlemleri durdurulmalıdır. Site aracı otomatik
geri yükleme sağlamaz; ayrıca sistem yedeği alın.

#### Ayrı Supabase ortamında test ve geçiş planı

Bu testler **henüz gerçek Supabase, Storage veya Netlify üzerinde yapılmadı**.
Canlı projeye bağlanmadan aşağıdaki işlemleri yalnızca ayrı, boş ve kaybı
kabul edilebilir bir test projesinde gerçekleştirin:

1. Ayrı bir Supabase projesi, Auth hesabı, Netlify test sitesi, proje anahtarları
   ve yerel test yedek klasörleri oluşturun. Test URL ve anahtarlarının canlı
   projeye ait olmadığını iki kez kontrol edin. Sadece test projesine gereken
   şema ve migration dosyalarını uygulayın; RLS ve bucket politikalarını
   doğrulayın. Gizli anahtar ve şifreleri sohbete veya depoya yazmayın.
2. Gerçek sipariş verisi yerine sahte sipariş ve numuneler; bağlı üretim
   notları, sevkiyatlar, iki tür malzeme ve ekler oluşturun. Her iki bucket'a
   iç içe yollarda fotoğraf, açılabilir PDF/teknik belge ve hiçbir kayda bağlı
   olmayan dosyalar ekleyin. Bir bucket'ı ayrıca boş deneyin; sayfalama için
   100'den fazla nesne içeren senaryo oluşturun.
3. Yönetici şifresinin yanlışını, süresi dolan/sonlandırılan oturumu, normal
   kullanıcı ve doğrudan yetkisiz API isteklerini sınayın; hiçbir yönetici
   verisi dönmemeli. Sayfa yenileme, normal çıkış ve çoklu Function instance
   deneme sınırını doğrulayın. Şifrenin normal şifreden farklı olmasını sağlayın.
4. Yazma işlemlerini durdurup site yedeği alın. Altı tabloyu, ID ve ilişkileri,
   iki bucket'ın nesne yollarını ve sayılarını envanterle karşılaştırın;
   dosyaların SHA-256 özetlerini kaynakla karşılaştırıp PDF ve fotoğrafları
   açın. Listeleme sayfalaması, bucket ayarları ve MIME/metaverilerin gerçekte
   dönen alanlarını doğrulayın. Yedek sırasında kayıt/dosya değişikliği, eksik
   referans, ağ kesintisi ve yetki süresi bitmesini deneyin: hiçbirinde eksik
   yedek başarılı gösterilmemeli. Eski yedek biçimini inceleyin.
5. Güvenli geri yükleme geliştirilmeden canlı veri değiştiren hiçbir test
   yapmayın. Ayrı projede geliştirilecek geri yükleme, doğrulanmış yedekten
   önce güncel güvenlik yedeği almalı; dosyaları ve verileri izole hazırlayıp
   doğrulamalı; ID ve yolları korumalı; veritabanı ve Storage'ın farklı
   işlemler olduğunu hesaba katmalıdır. Tekrar geri yükleme, bozuk/eksik
   dosya, her aşamada hata/ağ kesintisi, süreç sonlanması ve eşzamanlı yazma
   senaryolarında eski durumun kurtarılması kanıtlanmadan etkinleştirmeyin.
6. Başarılı geri yükleme testinden sonra altı tablonun tam içeriğini,
   ilişkileri, iki bucket'ın tüm nesnelerini, fotoğraf/PDF açılmasını, RLS ve
   uygulama işlemlerini doğrulayın. Güvenli geri dönüş, kurtarma sorumlusu,
   bakım/yazma durdurma süresi ve canlı öncesi bağımsız sistem yedeği
   belgelenmeden dağıtım kararı vermeyin.

#### Yeni Windows sistem yedeği

Proje klasöründe **`YedekAl.cmd`** dosyasına çift tıklayın veya bir terminalde
`node .\scripts\system-backup.mjs` çalıştırın. Bu yeni yol rclone kullanmaz;
eski `scripts/backup.mjs` ve eski yedeklerin incelemesi korunmuştur.
Docker Desktop açık olmalı; Node.js, Git, proje bağımlılıkları ve yerel
`public.ecr.aws/supabase/postgres:17.12.0.002` Docker imajı bulunmalıdır.
Güvenlik açısından yalnızca bağlantı davranışı incelenmiş proje içi Supabase
CLI 3.6.0 kabul edilir; farklı sürüm kullanıldığında araç bağlantı kurmaz.
Bu istemci PostgreSQL 17'den yeni sunucuları yedekleyemez; desteklenmeyen sürümde
işlem başarısız olur. Docker veya CLI erişilemezse mevcut yedekler etkilenmez.

İlk kullanımda Supabase Dashboard → **Connect → Session pooler** ekranındaki
proje referansını ve sunucu adını girin. Parolayı bağlantı adresiyle birlikte
değil, gizli parola istemine girin. Storage için Dashboard'daki sunucu tarafı
`sb_secret_...` veya eski `service_role` anahtarını gizli isteme girin.
Son olarak en az 16 karakterli, diğer parolalardan farklı bir yedek şifreleme
parolası oluşturun. Uzun ve rastgele bir parola kullanın; parolayı ayrıca
güvenli bir parola kasasında saklayın. **Kaybolursa yedek açılamaz.**
Bu değerleri sohbet, komut satırı argümanı veya Git'e yazmayın. Kayıtlı
veritabanı parolasını bilmiyorsanız güvenli kasanızdan bulun; **parolayı
sıfırlamak mevcut bağlantıları bozabilir**, otomatik sıfırlama yapılmaz.
Yedek klasörünün var olması ve kaynak deposunun dışında bulunması gerekir.
Önerilen masaüstü klasörü OneDrive altındaysa şifreli arşiv ve özet rapor
eşitlenebilir; OneDrive hesap erişimlerini ayrıca yönetin.

Bilgiler `%LOCALAPPDATA%\ModDisplayBackup\credentials.dat` dosyasında Windows
DPAPI ile yalnızca aynı Windows kullanıcı hesabında açılabilecek şekilde
şifrelenir. Yönetici yetkisi veya aynı hesaba erişimi olan kötü amaçlı yazılım
bu korumayı aşabilir. Şifreleme parolası da sonraki kullanımlar için aynı
şekilde korunur; bağımsız kurtarma için parola kasasındaki kopya gereklidir.
Bilgileri yenilemek için `node .\scripts\system-backup.mjs --setup` kullanın;
bu işlem tek başına Supabase'e bağlanmaz veya yedek almaz. Eski yedekler
oluşturuldukları sıradaki parolayla korunmaya devam eder.
Supabase CLI rol dökümü için parolayı geçici Docker konteynerine aktarır;
Docker yönetim erişimi olanlar işlem sırasında konteyner ortamını görebilir.
Komut her çalışmada, bağlantıdan **önce** alınacak verileri ve yetkileri
gösterir; bütün cihazlarda yazmayı durdurduğunuzu `EVET` ile onaylamadan
bağlanmaz.

Araç mevcut `postgres` hesabıyla TLS sertifikasını doğrulayarak şema, veriler,
Auth kullanıcı ve kimlik kayıtları dahil erişilebilir veritabanını ve rolleri
okur; ayrı olarak iki uygulama bucket'ının güncel nesnelerini ve Git tarafından
listelenen mevcut kaynak/migration dosyalarını kopyalar. Veritabanında geçici
rol, kullanıcı veya yetki oluşturmaz. Postgres hesabının ilgili tüm tabloları
ve rolleri okuyabilmesi gerekir; Storage secret/service-role anahtarı RLS'yi
aşan geniş yetki taşır. Eksik yetki, desteklenmeyen tablo, erişilemeyen dosya,
değişen envanter veya sayı uyuşmazlığı işlemi durdurur.

Veritabanı dökümündeki satır sayıları canlı tablo sayılarıyla; dosyalar ikinci
indirmeyle ve SHA-256 ile karşılaştırılır. Kopyalanan dosyalar tekrar okunup
özetlenir. Sonuç ayrı tarihli klasördedir. Veritabanı, Auth, Storage, kaynak
kodu ve ayrıntılı dosya özetleri `YEDEK.mdbak` içinde AES-256-GCM ile
şifrelenir; `YEDEK_RAPORU.txt` şifrelenmemiş özet sayıları ve arşiv özetini
gösterir. Rapor ve dış manifest parola tabanlı HMAC ile korunur.
**`BASARILI.json` yoksa yedek tamamlanmamıştır.** Sonradan kontrol etmek için
parola güvenli isteme girilir:

```powershell
node .\scripts\system-backup.mjs --verify "D:\ModYedek\olusan-yedek-klasoru"
```

Şifreli arşiv birden fazla kez, rapor ve manifest yazıldıktan sonra yeniden
yerel diskten okunur. Bu, eksik
veya bozulan yerel kopyayı tespit eder; OneDrive'ın buluta yüklemeyi
tamamladığını kanıtlamaz. OneDrive senkronizasyon durumunu ayrıca kontrol edin.
Yedekleme sırasında OneDrive dışında, Windows kullanıcı izinleri kısıtlanmış
yerel geçici klasörde **şifrelenmemiş çalışma dosyaları** bulunur ve işlem
sonunda silinir. Ani kapanma veya silme hatası bunları bırakabilir; hata
mesajındaki klasörü güvenle temizleyin. Silme güvenli disk silme garantisi
değildir; bilgisayarda BitLocker gibi tam disk şifrelemesi önerilir.

Arşiv biçimi, ileride bağımsız kurtarma araçları geliştirilebilmesi için:
`MODBACKUP1\n` (11 bayt), 16 bayt scrypt tuzu, 12 bayt GCM nonce, şifreli TAR
akışı ve son 16 baytta GCM etiketi. Başlık GCM ek doğrulama verisidir. Anahtar
paroladan scrypt (`N=32768`, `r=8`, `p=1`, 32 bayt) ile türetilir. Dış
manifestteki `authentication`, `auth_salt` ile aynı scrypt parametrelerinden
türetilen ayrı anahtarla, `authentication` alanı çıkarılmış manifestin
boşluksuz UTF-8 JSON gösterimi üzerinde HMAC-SHA-256 değeridir. Otomatik geri
yükleme uygulanmamıştır.

Git tarafından yok sayılan dosyalar (özellikle `.env` ve yerel SQL yedekleri)
kopyalanmaz; gizli anahtar dosyası adları saptanırsa işlem durur. Git'in
yoksaymadığı dosyaların içeriklerinde gizli bilgi bulunmadığını ayrıca
denetleyin. Kaynak kodu kontrol edilmemiş yerel değişiklikleri de içerebilir.
Supabase/Netlify proje ayarları, API anahtarları, Vault kök şifreleme anahtarı,
özel veritabanı rol parolaları ve Storage geçmiş sürümleri kapsanmaz.
Döküm ve dosyalar tek atomik anlık görüntü değildir; kullanıcılar yedek bitene
kadar yazmamalıdır. Satır sayımı, satır sayısı değişmeden yapılan içerik
değişikliklerini saptamaz. Doğrulama gerçek geri yüklenebilirliği kanıtlamaz.
Gerçek proje ve ayrı test projesine geri yükleme henüz denenmemiştir; ilk
gerçek yedek için uygulamadaki onaydan önce bu sınırlamaları değerlendirin.
Bkz. [Supabase yedekleme ve geri yükleme sınırları](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).

#### Önceki yönetici aracı

`scripts/backup.mjs`, Supabase CLI ile veritabanı rol, şema ve verilerini;
rclone ile projedeki tüm Storage bucket'larının güncel dosyalarını bilgisayara
kopyalar. Her bucket'ı kaynaktan tekrar okuyarak karşılaştırır; ardından yerel
dosyaların SHA-256 değerlerini `BASARILI.json` dosyasına yazar. Bir adım hata
verirse bu dosya oluşturulmaz: **böyle bir klasör eksik yedektir**. Araç canlı
verileri silmek veya değiştirmek için tasarlanmamıştır ve önceki yedekleri
silmez. Bununla birlikte CLI'nin proje referansıyla bağlantı kurarken geçici
veritabanı rolü oluşturma ihtimali ve kullanılan sürümdeki bağlantı yöntemi
ayrıca doğrulanmalıdır. Üretimde hiçbir değişikliğe izin verilmiyorsa aşağıdaki
komutu bu doğrulama yapılmadan çalıştırmayın.

Bu araç henüz kaynak kodu yedeği veya veritabanı kayıt sayısı raporu üretmez.
`BASARILI.json`, istenen eksiksiz sistem yedeğinin alındığını veya Auth dahil
geri yüklemenin denenmiş olduğunu göstermez. Projeye kurulu Supabase CLI
varsa araç bunu kullanır; aksi halde PATH üzerinde `supabase` arar.

Bu kopya Supabase proje ayarlarını, API anahtarlarını, Netlify ortam
değişkenlerini veya şifreleri otomatik yedeklemez. Supabase tarafından
yönetilen `auth` ve `storage` şemalarındaki özel politika ve tetikleyicilerin
de ayrıca yeniden kurulması gerekebilir. Storage geçmiş sürümleri değil,
güncel dosyalar kopyalanır. Aynı anda yapılan yazılar nedeniyle veritabanı ve
dosyalar tek bir atomik anlık görüntü değildir: **yedekleme bitene kadar tüm
cihazlarda veri girişini ve dosya değişikliklerini durdurun**.

#### Bir defalık kurulum

Bu adımları yalnızca güvenilir bir yönetici bilgisayarında uygulayın:

1. Node.js 22 veya üstünü, [Docker Desktop](https://www.docker.com/products/docker-desktop/),
   [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)
   ve [rclone](https://rclone.org/install/) kurun. Windows'ta `supabase.exe`,
   `rclone.exe` ve `docker.exe` terminalin PATH'inde olmalıdır. Docker Desktop'ı
   başlatın. Supabase CLI'nin `--remote` desteği olan güncel sürümünü kullanın.
2. Supabase Dashboard'da projenizin 20 karakterli proje referansını bulun.
   Terminalde `supabase login` çalıştırın. Veritabanı parolası istendiğinde
   yalnızca kendi bilgisayarınızda girin.
3. Dashboard → **Storage → S3 Configuration → Access keys** bölümünden bir
   S3 anahtar çifti oluşturun; aynı ekrandaki endpoint ve region değerlerini
   not edin. Bu anahtarlar **tüm Storage bucket'larına tam erişim sağlar ve
   RLS'yi aşar**.
4. Terminalde `rclone config` ile örneğin `supabasebackup` adında yeni bir
   `s3` kaynağı oluşturun. Sağlayıcı olarak `Other` seçin, S3 anahtarlarını,
   proje region ve endpoint değerini girin; `env_auth` için `false` seçin.
   S3 endpoint'i `https://<proje-ref>.supabase.co/storage/v1/s3` veya
   `https://<proje-ref>.storage.supabase.co/storage/v1/s3` biçiminde olmalı.
   Diğer seçeneklerde rclone varsayılanlarını kullanabilirsiniz.
5. Anahtarları, rclone yapılandırmasını ve Supabase oturumunu koruyun;
   anahtarları sohbetlere, Git'e, web uygulamasına veya komut geçmişine
   yazmayın. Yedek klasörünü kod deposunun dışında, tercihen şifreli bir harici
   diskte oluşturun; örneğin `D:\ModYedek`.

#### Her yedeklemede

1. Tüm cihazlarda veri girişi ve dosya işlemlerini durdurun.
2. Proje klasöründe terminal açın; aşağıdaki iki örnek değeri kendi proje
   referansınız ve klasörünüzle değiştirip çalıştırın:

   ```powershell
   node .\scripts\backup.mjs --backup-root "D:\ModYedek" --project-ref "<proje-ref>" --storage-remote "supabasebackup" --writes-paused
   ```

3. Komut tamamlanana ve oluşan klasörde `BASARILI.json` görünene kadar
   bekleyin. Hata olursa mesajı kontrol edip yeniden çalıştırın; eksik klasör
   güvenilir bir yedek değildir. Yeterli disk alanı bırakın; dosya karşılaştırması
   Storage içeriğini ikinci kez okuduğu için zaman ve internet kullanır.
4. Yedekleme tamamlandıktan sonra kullanıcılar yeniden çalışabilir. Her gün
   yedek alın; eski kopyaları da koruyun. Ayrı bir şifreli diskte ikinci kopya
   bulundurun ve diskin bilgisayara sürekli bağlı kalmamasını sağlayın.

Yedek dosyalarını daha sonra bütünlük açısından kontrol etmek için oluşan
klasörün adını kullanın:

```powershell
node .\scripts\backup.mjs --verify "D:\ModYedek\mod-display-OLUSAN-KLASOR"
```

Bu kontrol dosya eksiklerini ve SHA-256 değişikliklerini bulur; tek başına geri
yüklemenin çalışacağını veya yedeğin değiştirilmediğini kanıtlamaz. Düzenli
olarak **ayrı bir test Supabase projesine** geri yükleme denemesi yapın.
Canlı projeye geri yükleme mevcut verilerin üzerine yazabilir; önce güncel
kopyayı koruyun. Veritabanı için Supabase'in
[resmî geri yükleme rehberini](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore),
Storage için [S3 aktarım rehberini](https://supabase.com/docs/guides/self-hosting/copy-from-platform-s3)
izleyin; bucket ayarlarını, RLS politikalarını, kullanıcı kimliklerini ve
Netlify ayarlarını test projesinde ayrıca doğrulayın. Storage dosyalarını doğrudan
veritabanı tablolarına yazmayın; Storage API/S3 üzerinden yükleyin.

Bu yönetici aracı ve sitedeki düğme kendi başlarına zamanlanmış değildir;
yedek alınmadıysa koruma sağlamaz.
Gerçek yedekler ve geri yükleme testi sizin ortamınızda ayrıca yapılmalıdır.

Kaynak: [Supabase veritabanı yedekleri](https://supabase.com/docs/guides/platform/backups)
ve [Supabase S3 anahtarlarının yetkileri](https://supabase.com/docs/guides/storage/s3/authentication).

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
