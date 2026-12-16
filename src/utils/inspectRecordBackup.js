import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { BACKUP_BUCKETS, BACKUP_TABLES, isBackupObjectPath } from "./backupScope.js";

async function fileHash(file) {
  const hash = sha256.create();
  const reader = file.stream().getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
  return bytesToHex(hash.digest());
}

export async function inspectRecordBackup(root, onProgress = () => {}) {
  let manifest;
  try {
    manifest = JSON.parse(await (await (await root.getFileHandle("BASARILI.json")).getFile()).text());
  } catch {
    throw new Error("BASARILI.json okunamadı veya geçerli JSON değil.");
  }
  if (manifest?.format !== 1 || !manifest.tables || !Array.isArray(manifest.files) ||
      typeof manifest.completed_utc !== "string" || !Number.isFinite(Date.parse(manifest.completed_utc))) {
    throw new Error("Bu yedek biçimi desteklenmiyor veya yedek eksik.");
  }
  const hasHashes = manifest.table_sha256 !== undefined;
  const hasStorageInventory = manifest.storage !== undefined;
  const references = new Set();
  const isHash = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  if (hasHashes && (!manifest.table_sha256 || !BACKUP_TABLES.every((table) => isHash(manifest.table_sha256[table])) ||
      !manifest.files.every((item) => isHash(item?.sha256)))) {
    throw new Error("Yedek bütünlük bilgileri eksik veya geçersiz.");
  }
  let data;
  let files;
  try {
    data = await root.getDirectoryHandle("veriler");
    files = await root.getDirectoryHandle("dosyalar");
  } catch {
    throw new Error("Yedekte veri veya dosya klasörü bulunamadı.");
  }
  for (const table of BACKUP_TABLES) {
    onProgress(`${table} kontrol ediliyor...`);
    let rows;
    let file;
    try {
      file = await (await data.getFileHandle(`${table}.json`)).getFile();
      rows = JSON.parse(await file.text());
    }
    catch { throw new Error(`${table} dosyası eksik veya okunamıyor.`); }
    if (!Array.isArray(rows) || !Number.isSafeInteger(manifest.tables[table]) ||
        manifest.tables[table] < 0 || rows.length !== manifest.tables[table]) {
      throw new Error(`${table} kayıt sayısı yedek listesiyle uyuşmuyor.`);
    }
    if (hasHashes && await fileHash(file) !== manifest.table_sha256[table]) {
      throw new Error(`${table} dosyasının bütünlük kontrolü başarısız.`);
    }
    if (hasStorageInventory) {
      for (const row of rows) {
        if (table === "orders" || table === "samples") {
          for (let slot = 1; slot <= 3; slot += 1) {
            const path = row?.[`photo_${slot}_path`];
            if (path) references.add(`mod-display-products\0${path}`);
          }
        } else if (table === "record_attachments") {
          if (!isBackupObjectPath(row?.storage_path)) throw new Error("Yedekte geçersiz dosya bağlantısı var.");
          references.add(`mod-display-documents\0${row.storage_path}`);
        }
      }
    }
  }
  const paths = new Set();
  const storagePaths = new Set();
  const counts = Object.fromEntries(BACKUP_BUCKETS.map((bucket) => [bucket, 0]));
  if (hasStorageInventory && (manifest.storage?.scope !== "application_bucket_current_objects" ||
      !Array.isArray(manifest.storage.buckets) || manifest.storage.buckets.length !== BACKUP_BUCKETS.length ||
      !BACKUP_BUCKETS.every((bucket) => manifest.storage.buckets.filter((item) => item?.id === bucket).length === 1))) {
    throw new Error("Yedek dosya alanı envanteri geçersiz.");
  }
  for (const [index, item] of manifest.files.entries()) {
    onProgress(`Dosyalar kontrol ediliyor: ${index + 1} / ${manifest.files.length}`);
    const match = typeof item?.local_file === "string" && item.local_file.match(/^dosyalar\/([0-9]{6,}\.[a-z0-9]{1,6})$/);
    if (!match || paths.has(match[1]) || !Number.isSafeInteger(item.size) || item.size < 0) {
      throw new Error("Yedek dosya listesi geçersiz.");
    }
    paths.add(match[1]);
    if (hasStorageInventory) {
      const objectPath = item.storage_object?.key || item.storage_object?.name;
      const key = `${item.bucket}\0${item.original_path}`;
      if (!BACKUP_BUCKETS.includes(item.bucket) || !isBackupObjectPath(item.original_path) ||
          objectPath !== item.original_path || storagePaths.has(key)) {
        throw new Error("Yedek dosya alanı envanteri geçersiz.");
      }
      storagePaths.add(key);
      counts[item.bucket] += 1;
    }
    let file;
    try { file = await (await files.getFileHandle(match[1])).getFile(); }
    catch { throw new Error("Yedekte listelenen bir dosya bulunamadı."); }
    if (file.size !== item.size) throw new Error("Yedekteki bir dosyanın boyutu uyuşmuyor.");
    if (hasHashes && await fileHash(file) !== item.sha256) throw new Error("Bir dosyanın bütünlük kontrolü başarısız.");
  }
  if (hasStorageInventory && manifest.storage.buckets.some((bucket) =>
    !Number.isSafeInteger(bucket.object_count) || bucket.object_count !== counts[bucket.id])) {
    throw new Error("Yedek dosya alanı sayıları uyuşmuyor.");
  }
  if ([...references].some((key) => !storagePaths.has(key))) {
    throw new Error("Yedekte kayda bağlı bir dosya eksik.");
  }
  return {
    completed: manifest.completed_utc,
    orders: manifest.tables.orders,
    samples: manifest.tables.samples,
    files: manifest.files.length,
    hasHashes,
    hasStorageInventory,
  };
}
