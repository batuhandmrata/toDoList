import { createClient } from "@supabase/supabase-js";
import { createHash, randomBytes } from "node:crypto";
import { Buffer } from "node:buffer";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fileManifest } from "./backup.mjs";
import { loadCredentials, saveCredentials } from "./backup-credentials.mjs";
import { backupDatabase, copyCounts, databaseTarget } from "./database-backup.mjs";
import { backupSource } from "./source-backup.mjs";
import { backupStorage } from "./storage-backup.mjs";
import { encryptDirectory, makePrivateStage, signManifest, verifyEncryptedFile, verifyManifestSignature } from "./encrypted-backup.mjs";

const REPOSITORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUCKETS = ["mod-display-products", "mod-display-documents"];
const HINTS = {
  "hazirlik": "Yedek klasorunu ve disk alanini kontrol edin.",
  "kaynak kodu": "Git, kaynak dosyalari, gizli dosya adlari ve disk erisimini kontrol edin.",
  "veritabani ve Auth": "Docker, proje ici Supabase CLI 3.6.0, TLS ve veritabani okuma izinlerini kontrol edin.",
  "Storage": "Proje anahtarini, dosya alanlarini, ag erisimini ve dosya surumlerini kontrol edin.",
  "rapor ve butunluk": "Disk alanini ve dosya butunlugunu kontrol edin.",
  "sifreleme": "Sifreleme parolasini, Windows izinlerini ve disk alanini kontrol edin.",
  "gecici dosyalar": "Gecici klasorun silinmesini ve disk izinlerini kontrol edin.",
};

function isInside(parent, target) {
  const relative = path.relative(parent, target);
  return !relative || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function secretKeyValid(key) {
  if (typeof key !== "string") return false;
  if (key.startsWith("sb_secret_")) return key.length > 10;
  try {
    return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")).role === "service_role";
  } catch {
    return false;
  }
}

function validateCredentials(credentials) {
  if (!credentials || typeof credentials !== "object") throw new Error("Kimlik bilgileri gecersiz.");
  databaseTarget(credentials.projectRef, credentials.dbHost);
  if (!secretKeyValid(credentials.serviceKey) || typeof credentials.dbPassword !== "string" ||
      !credentials.dbPassword || /[\r\n]/.test(credentials.dbPassword) ||
      typeof credentials.backupPassword !== "string" || [...credentials.backupPassword].length < 16 ||
      credentials.backupPassword === credentials.dbPassword || credentials.backupPassword === credentials.serviceKey ||
      typeof credentials.backupRoot !== "string" || !credentials.backupRoot) {
    throw new Error("Kimlik bilgileri veya yedek klasoru gecersiz.");
  }
}

function report(started, tables, storage, sourceCount) {
  const tableLines = tables.map(({ table, count }) => `  ${table}: ${count}`).join("\n");
  const bucketLines = storage.buckets.map(({ info, count }) => `  ${info.id}: ${count}`).join("\n");
  return `MOD DISPLAY SISTEM YEDEGI
Baslangic (UTC): ${started.toISOString()}
Kaynak dosyalari: ${sourceCount}
Dosya alanlari:
${bucketLines}
Veritabani kayitlari:
${tableLines}

Storage dosyalari kaynaktan iki kez okunarak SHA-256 ile karsilastirildi.
Dosyalarin tek tek SHA-256 ozetleri sifreli arsivdeki BASARILI.json icindedir.
Yedek atomik degildir: tum yazma islemleri yedek bitene kadar durdurulmalidir.
Tamamlanmis sayilmasi icin BASARILI.json bulunmali ve yedek dogrulanmalidir.
Supabase/Netlify proje ayarlari, API anahtarlari, ozel rol parolalari, Vault sifreleme anahtari ve
Storage gecmis surumleri dahil degildir. Geri yukleme test edilmemistir.
Yedek Auth parola ozetleri ve musteri verileri icerebilir; guvenli saklayin.
`;
}

export async function createSystemBackup(credentials, dependencies = {}) {
  validateCredentials(credentials);
  const repository = await realpath(dependencies.repository || REPOSITORY);
  const root = await realpath(credentials.backupRoot);
  if (!(await stat(root)).isDirectory() || isInside(repository, root)) {
    throw new Error("Yedek klasoru kaynak deposunun disinda bir klasor olmali.");
  }
  const started = new Date();
  const folder = await mkdtemp(path.join(root, `mod-display-${started.toISOString().replace(/[:.]/g, "-")}-`));
  const progress = dependencies.onProgress || ((message) => console.log(message));
  let phase = "hazirlik";
  let stage;
  try {
    stage = await (dependencies.makeStage || makePrivateStage)();
    const database = path.join(stage, "database");
    const storage = path.join(stage, "storage");
    const source = path.join(stage, "source");
    await mkdir(database);
    await mkdir(storage);
    await mkdir(source);
    phase = "kaynak kodu";
    progress("Kaynak kodu ve migration dosyalari kopyalaniyor...");
    const files = await (dependencies.source || backupSource)(repository, source);
    phase = "veritabani ve Auth";
    progress("Veritabani ve Auth dokumu aliniyor ve kayitlar sayiliyor...");
    const tables = await (dependencies.database || backupDatabase)({
      projectRef: credentials.projectRef, host: credentials.dbHost,
      password: credentials.dbPassword, directory: database,
    });
    phase = "Storage";
    progress("Storage dosyalari indiriliyor ve karsilastiriliyor...");
    const url = `https://${credentials.projectRef}.supabase.co`;
    const client = dependencies.client || createClient(url, credentials.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const stored = await (dependencies.storage || backupStorage)(client, url, storage);
    phase = "rapor ve butunluk";
    progress("Rapor ve yerel SHA-256 dogrulamasi hazirlaniyor...");
    const reportText = report(started, tables, stored, files.length);
    await writeFile(path.join(stage, "YEDEK_RAPORU.txt"), reportText, { flag: "wx" });
    const first = (await fileManifest(stage)).sort((a, b) => a.path.localeCompare(b.path));
    const second = (await fileManifest(stage)).sort((a, b) => a.path.localeCompare(b.path));
    if (JSON.stringify(first) !== JSON.stringify(second)) throw new Error("Yerel dosyalarin ozeti degisti.");
    const manifest = {
      format: 2,
      project_ref: credentials.projectRef,
      started_utc: started.toISOString(),
      completed_utc: new Date().toISOString(),
      source_count: files.length,
      tables,
      buckets: stored.buckets.map(({ info, count }) => ({ id: info.id, count })),
      files: first,
    };
    await verifyManifest(stage, manifest);
    await writeFile(path.join(stage, "BASARILI.json"), JSON.stringify(manifest, null, 2), { flag: "wx" });

    phase = "sifreleme";
    progress("Yedek AES-256-GCM ile sifreleniyor ve yeniden okunuyor...");
    const partialArchive = path.join(folder, "YEDEK.mdbak.part");
    const archive = path.join(folder, "YEDEK.mdbak");
    const plainHash = await encryptDirectory(stage, partialArchive, credentials.backupPassword);
    const firstCheck = await verifyEncryptedFile(partialArchive, credentials.backupPassword, plainHash);
    await rename(partialArchive, archive);
    const secondCheck = await verifyEncryptedFile(archive, credentials.backupPassword, plainHash);
    if (JSON.stringify(firstCheck) !== JSON.stringify(secondCheck)) throw new Error("Sifreli yedek degisti.");
    phase = "gecici dosyalar";
    await rm(stage, { recursive: true, force: false });
    stage = undefined;

    phase = "rapor ve butunluk";
    const finalReport = `${reportText}\nSifreli arsiv boyutu: ${secondCheck.size} bayt\nSifreli arsiv SHA-256: ${secondCheck.sha256}\n`;
    await writeFile(path.join(folder, "YEDEK_RAPORU.txt"), finalReport, { flag: "wx" });
    const reportHash = createHash("sha256").update(finalReport).digest("hex");
    if (createHash("sha256").update(await readFile(path.join(folder, "YEDEK_RAPORU.txt"))).digest("hex") !== reportHash ||
        JSON.stringify(await verifyEncryptedFile(archive, credentials.backupPassword, plainHash)) !== JSON.stringify(secondCheck)) {
      throw new Error("Yedek veya rapor yeniden okunamadi.");
    }
    const outerManifest = {
      format: 3,
      started_utc: manifest.started_utc,
      completed_utc: new Date().toISOString(),
      source_count: files.length,
      tables,
      buckets: manifest.buckets,
      archive: secondCheck,
      report_sha256: reportHash,
      auth_salt: randomBytes(16).toString("hex"),
    };
    outerManifest.authentication = signManifest(outerManifest, credentials.backupPassword);
    const temporary = path.join(folder, "BASARILI.json.tmp");
    const manifestText = JSON.stringify(outerManifest, null, 2);
    await writeFile(temporary, manifestText, { flag: "wx" });
    if (await readFile(temporary, "utf8") !== manifestText) throw new Error("Yedek manifesti yeniden okunamadi.");
    await rename(temporary, path.join(folder, "BASARILI.json"));
    return folder;
  } catch {
    let cleanupWarning = "";
    if (stage) {
      try {
        await rm(stage, { recursive: true, force: false });
      } catch {
        cleanupWarning = ` Gizli gecici klasor silinemedi; elle guvenli temizleyin: ${stage}.`;
      }
    }
    const message = `Yedek tamamlanamadi. Asama: ${phase}. ${HINTS[phase]}${cleanupWarning}`;
    try {
      await writeFile(path.join(folder, "HATA_RAPORU.txt"),
        `${message}\nBASARILI.json olmayan klasor eksiktir.\n`, { flag: "wx" });
    } catch {
      throw new Error(`Yedek tamamlanamadi; hata raporu da yazilamadi. Asama: ${phase}.${cleanupWarning} Klasor: ${folder}`);
    }
    throw new Error(`${message} Klasor: ${folder}`);
  }
}

export async function verifySystemBackup(folder, password) {
  const root = await realpath(folder);
  const manifest = JSON.parse(await readFile(path.join(root, "BASARILI.json"), "utf8"));
  if (manifest.format === 2) {
    await verifyManifest(root, manifest);
  } else if (manifest.format === 3 && manifest.archive && typeof password === "string" && password) {
    verifyManifestSignature(manifest, password);
    const archive = await verifyEncryptedFile(path.join(root, "YEDEK.mdbak"), password);
    const reportContent = await readFile(path.join(root, "YEDEK_RAPORU.txt"));
    if (archive.size !== manifest.archive.size || archive.sha256 !== manifest.archive.sha256 ||
        createHash("sha256").update(reportContent).digest("hex") !== manifest.report_sha256) {
      throw new Error("Sifreli yedek veya rapor degismis.");
    }
  } else {
    throw new Error("Yedek manifesti veya sifreleme parolasi gecersiz.");
  }
  return manifest;
}

async function verifyManifest(root, manifest) {
  if (manifest.format !== 2 || !Array.isArray(manifest.files) || !Array.isArray(manifest.tables) ||
      !Array.isArray(manifest.buckets) || manifest.buckets.length !== BUCKETS.length ||
      !BUCKETS.every((id) => manifest.buckets.some((bucket) => bucket.id === id))) {
    throw new Error("Yedek manifesti gecersiz.");
  }
  const actual = (await fileManifest(root)).filter((file) => file.path !== "BASARILI.json");
  const saved = new Map(manifest.files.map((file) => [file.path, file]));
  if (saved.size !== manifest.files.length || actual.length !== saved.size ||
      actual.some((file) => saved.get(file.path)?.size !== file.size || saved.get(file.path)?.sha256 !== file.sha256)) {
    throw new Error("Yedekte eksik, eklenmis veya degismis dosya var.");
  }
  for (const required of [
    path.join("database", "database.sql"), path.join("database", "roles.sql"),
    path.join("storage", "ENVANTER.json"), path.join("source", "package.json"), "YEDEK_RAPORU.txt",
  ]) {
    if (!saved.has(required)) throw new Error("Yedekte gerekli bir dosya eksik.");
  }
  const counts = await copyCounts(path.join(root, "database", "database.sql"));
  if (counts.size !== manifest.tables.length ||
      new Set(manifest.tables.map(({ table }) => table)).size !== manifest.tables.length ||
      manifest.tables.some(({ table, count }) => counts.get(table) !== count)) {
    throw new Error("Veritabani kayit sayilari manifestle uyusmuyor.");
  }
  const inventory = JSON.parse(await readFile(path.join(root, "storage", "ENVANTER.json"), "utf8"));
  if (!Array.isArray(inventory.files) || !Array.isArray(inventory.buckets)) throw new Error("Dosya envanteri gecersiz.");
  if (inventory.files.some((file) => !BUCKETS.includes(file.bucket) || typeof file.key !== "string")) {
    throw new Error("Dosya envanteri gecersiz.");
  }
  const keys = inventory.files.map((file) => `${file.bucket}\0${file.key}`);
  if (new Set(keys).size !== keys.length) throw new Error("Dosya envanterinde tekrar var.");
  if (!Number.isSafeInteger(manifest.source_count) ||
      actual.filter((file) => file.path.startsWith(`source${path.sep}`)).length !== manifest.source_count) {
    throw new Error("Kaynak dosyasi sayisi uyusmuyor.");
  }
  for (const bucket of manifest.buckets) {
    if (!(await stat(path.join(root, "storage", bucket.id))).isDirectory()) {
      throw new Error("Dosya alani klasoru eksik.");
    }
    const files = inventory.files.filter((file) => file.bucket === bucket.id);
    const storedCount = actual.filter((file) => file.path.startsWith(`storage${path.sep}${bucket.id}${path.sep}`)).length;
    if (files.length !== bucket.count || files.length !== storedCount ||
        inventory.buckets.filter((item) => item?.info?.id === bucket.id && item.count === bucket.count).length !== 1 ||
        files.some((file) => {
      const name = `${createHash("sha256").update(file.key).digest("hex")}.bin`;
      const local = saved.get(path.join("storage", bucket.id, name));
      return file.localName !== name || !local || local.size !== file.size || local.sha256 !== file.sha256;
    })) throw new Error("Dosya alani sayilari veya ozetleri uyusmuyor.");
  }
}

function ask(question) {
  const interface_ = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => interface_.question(question, (answer) => {
    interface_.close();
    resolve(answer.trim());
  }));
}

function askSecret(question) {
  if (!process.stdin.isTTY) throw new Error("Gizli bilgi girisi icin etkilesimli terminal gereklidir.");
  process.stdout.write(question);
  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    const onKey = (character, key) => {
      if (key?.ctrl && key.name === "c") {
        finish();
        reject(new Error("Islem iptal edildi."));
      } else if (key?.name === "return" || key?.name === "enter") {
        finish();
        resolve(value);
      } else if (key?.name === "backspace") {
        value = value.slice(0, -1);
      } else if (character && !key?.ctrl && !key?.meta &&
          [...character].every((letter) => letter.charCodeAt(0) >= 32 && letter.charCodeAt(0) !== 127)) {
        value += character;
        if (value.length > 16384) {
          finish();
          reject(new Error("Gizli bilgi desteklenen uzunlugu asiyor."));
        }
      }
    };
    function finish() {
      process.stdin.off("keypress", onKey);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
    }
    process.stdin.on("keypress", onKey);
  });
}

async function askBackupPassword(dbPassword, serviceKey) {
  console.log("Yedek parolasini sifre kasaniza kaydedin; kaybolursa yedek acilamaz.");
  const password = await askSecret("Yedek sifreleme parolasi (en az 16 karakter): ");
  const confirmation = await askSecret("Yedek sifreleme parolasini tekrar girin: ");
  if ([...password].length < 16 || password !== confirmation || password === dbPassword || password === serviceKey) {
    throw new Error("Yedek parolasi en az 16 karakter, diger sifrelerden farkli ve tekrariyla ayni olmali.");
  }
  return password;
}

async function setup(file, replace = false) {
  console.log("Ilk kurulum: bilgileri bu terminale girin; gizli degerler goruntulenmez.");
  if (replace) console.log("Eski yedekler eski sifreleme parolasi ile korunmaya devam eder.");
  const projectRef = await ask("Supabase proje referansi: ");
  const dbHost = await ask("Session pooler sunucu adi: ");
  const suggested = path.join(process.env.OneDrive || path.join(os.homedir(), "OneDrive"), "Desktop", "Yedek");
  const backupRoot = await ask(`Yedek klasoru [${suggested}]: `) || suggested;
  databaseTarget(projectRef, dbHost);
  const resolvedRoot = await realpath(backupRoot);
  if (!(await stat(resolvedRoot)).isDirectory() || isInside(await realpath(REPOSITORY), resolvedRoot)) {
    throw new Error("Yedek klasoru kaynak deposunun disinda bir klasor olmali.");
  }
  const dbPassword = await askSecret("Veritabani parolasi: ");
  const serviceKey = await askSecret("Supabase secret/service-role anahtari: ");
  const backupPassword = await askBackupPassword(dbPassword, serviceKey);
  const credentials = { projectRef, dbHost, backupRoot, dbPassword, serviceKey, backupPassword };
  validateCredentials(credentials);
  await saveCredentials(file, credentials, { replace });
  console.log("Bilgiler Windows kullanicisina bagli olarak sifrelendi.");
  return credentials;
}

async function main() {
  if (process.argv[2] === "--verify" && process.argv.length === 4) {
    const manifest = JSON.parse(await readFile(path.join(process.argv[3], "BASARILI.json"), "utf8"));
    let password;
    if (manifest.format === 3) {
      if (!process.stdin.isTTY) throw new Error("Sifreli yedek dogrulamasi icin etkilesimli terminal gerekli.");
      password = await askSecret("Yedek sifreleme parolasi: ");
    }
    await verifySystemBackup(process.argv[3], password);
    console.log("Yedek ozeti ve kayit sayilari dogrulandi. Geri yukleme testi yapilmamistir.");
    return;
  }
  const setupOnly = process.argv.length === 3 && process.argv[2] === "--setup";
  if ((!setupOnly && process.argv.length !== 2) || process.platform !== "win32" || !process.env.LOCALAPPDATA || !process.stdin.isTTY) {
    throw new Error("Windows'ta etkilesimli terminal kullanin; dogrulama icin --verify ve klasor belirtin.");
  }
  const file = path.join(process.env.LOCALAPPDATA, "ModDisplayBackup", "credentials.dat");
  if (setupOnly) {
    await setup(file, true);
    return;
  }
  let credentials;
  try {
    credentials = await loadCredentials(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    credentials = await setup(file);
  }
  if (!credentials.backupPassword) {
    credentials.backupPassword = await askBackupPassword(credentials.dbPassword, credentials.serviceKey);
    await saveCredentials(file, credentials, { replace: true });
  }
  validateCredentials(credentials);
  console.log(`\nBu islem mevcut postgres kullanicisi ile veritabanini ve Auth kayitlarini okuyacak;
service-role anahtariyla ${BUCKETS.join(" ve ")} alanlarindaki tum guncel dosyalari indirecek;
proje kaynak kodunu kopyalayacaktir. Rol veya yetki olusturmaz.
Yedek sifreli olusturulur; islem sirasinda OneDrive disinda korumali gecici dosyalar kullanilir.
Secilen klasor OneDrive ile esitlesebilir; buluta yukleme durumu ayrica kontrol edilmelidir.
Supabase/Netlify ayarlari, sifreleme kok anahtari ve Storage gecmis surumleri dahil degildir.
Yedek boyunca tum cihazlarda yazma ve dosya islemlerini durdurun.`);
  if ((await ask("Okudum ve yazma islemlerini durdurdum. Devam icin EVET yazin: ")) !== "EVET") {
    throw new Error("Yedekleme baslatilmadi.");
  }
  console.log(`Yedek klasoru: ${await createSystemBackup(credentials)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
