import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { BACKUP_BUCKETS, BACKUP_TABLES, isBackupObjectPath } from "./backupScope.js";

const encoder = new TextEncoder();

async function digest(text) {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function writeText(directory, name, text, signal) {
  signal?.throwIfAborted();
  let created = false;
  let writer;
  try {
    const file = await directory.getFileHandle(name, { create: true });
    created = true;
    writer = await file.createWritable();
    signal?.throwIfAborted();
    await writer.write(text);
    signal?.throwIfAborted();
    await writer.close();
  } catch (error) {
    if (writer) await writer.abort(error).catch((abortError) => console.error("Yedek dosyası kapatılamadı:", abortError));
    if (created) {
      try {
        await directory.removeEntry(name);
      } catch {
        throw new Error("Başarı işareti temizlenemedi. Yedek klasörünü eksik kabul edin.");
      }
    }
    throw error;
  }
}

async function readPages(table, listPage, onPage, signal) {
  let offset = 0;
  let total = null;
  const hashes = [];
  do {
    signal?.throwIfAborted();
    const page = await listPage(table, offset);
    signal?.throwIfAborted();
    if (!Array.isArray(page.rows) || !Number.isSafeInteger(page.total) || page.total < 0 ||
        (total !== null && total !== page.total) || page.rows.length > page.total - offset ||
        (!page.rows.length && offset < page.total)) {
      throw new Error(`${table} kayıtları değişti veya eksik okundu. Yedeği tekrar başlatın.`);
    }
    total = page.total;
    const text = JSON.stringify(page.rows);
    hashes.push(await digest(text));
    if (onPage) await onPage(page.rows);
    offset += page.rows.length;
  } while (offset < total);
  return { total, hashes };
}

function collectFiles(table, rows, files) {
  for (const row of rows) {
    if (table === "orders" || table === "samples") {
      for (let slot = 1; slot <= 3; slot += 1) {
        const path = row[`photo_${slot}_path`];
        if (!path) continue;
        if (typeof path !== "string" || typeof row.id !== "string") throw new Error("Geçersiz fotoğraf kaydı.");
        const key = `mod-display-products\0${path}`;
        if (!files.has(key)) files.set(key, { kind: "photo", table, id: row.id, slot, path, bucket: "mod-display-products" });
      }
    } else if (table === "record_attachments") {
      if (typeof row.storage_path !== "string" || !row.storage_path || typeof row.id !== "string") {
        throw new Error("Geçersiz dosya kaydı.");
      }
      const key = `mod-display-documents\0${row.storage_path}`;
      if (!files.has(key)) files.set(key, {
        kind: "attachment",
        id: row.id,
        path: row.storage_path,
        bucket: "mod-display-documents",
        originalName: row.file_name,
        expectedSize: row.file_size,
      });
    }
  }
}

async function readStorage(listStoragePage, getBucket, onObject, signal) {
  const hash = sha256.create();
  const buckets = [];
  for (const bucket of BACKUP_BUCKETS) {
    signal?.throwIfAborted();
    const info = await getBucket(bucket);
    if (!info || info.id !== bucket) throw new Error(`${bucket} dosya alanı okunamadı.`);
    hash.update(encoder.encode(`${JSON.stringify(info)}\n`));
    const paths = new Set();
    const cursors = new Set();
    let cursor = null;
    do {
      signal?.throwIfAborted();
      const page = await listStoragePage(bucket, cursor);
      if (!page || !Array.isArray(page.objects) ||
          (page.nextCursor !== null && (typeof page.nextCursor !== "string" || !page.nextCursor ||
            page.nextCursor.length > 2048 || cursors.has(page.nextCursor))) ||
          (!page.objects.length && page.nextCursor !== null)) {
        throw new Error(`${bucket} dosya listesi eksik veya geçersiz.`);
      }
      for (const object of page.objects) {
        const path = object?.key || object?.name;
        if (!isBackupObjectPath(path) || paths.has(path) || typeof object.id !== "string" || !object.id ||
            typeof object.updated_at !== "string" || !Number.isFinite(Date.parse(object.updated_at)) ||
            !Number.isSafeInteger(object.metadata?.size) || object.metadata.size < 0 ||
            typeof object.metadata?.eTag !== "string" || !object.metadata.eTag) {
          throw new Error(`${bucket} dosya listesinde desteklenmeyen yol, tekrarlanan kayıt veya eksik sürüm bilgisi var. Yönetici yedekleme aracını kullanın.`);
        }
        paths.add(path);
        hash.update(encoder.encode(`${JSON.stringify([bucket, object])}\n`));
        if (onObject) onObject(bucket, path, object);
      }
      cursor = page.nextCursor;
      if (cursor !== null) cursors.add(cursor);
    } while (cursor !== null);
    buckets.push({ ...info, object_count: paths.size });
  }
  return { buckets, hash: bytesToHex(hash.digest()) };
}

async function writeDownload(directory, name, item, fetchFile, signal) {
  signal?.throwIfAborted();
  const file = await directory.getFileHandle(name, { create: true });
  const writer = await file.createWritable();
  let size = 0;
  let total = null;
  let etag = null;
  const hash = sha256.create();
  try {
    do {
      signal?.throwIfAborted();
      const response = await fetchFile(item, size, etag);
      signal?.throwIfAborted();
      if (!response.ok || !response.body) throw new Error("Bir dosya indirilemedi; yedek tamamlanmadı.");
      const headers = ["x-backup-offset", "x-backup-length", "x-backup-total"].map((key) => response.headers.get(key));
      if (headers.some((value) => value === null || !/^\d+$/.test(value))) {
        throw new Error("Dosya parçası doğrulanamadı; yedek tamamlanmadı.");
      }
      const [offset, length, partTotal] = headers.map(Number);
      const partEtag = response.headers.get("x-backup-etag");
      const expectedEtag = item.storageObject.metadata.eTag.replace(/^"|"$/g, "");
      if (![offset, length, partTotal].every(Number.isSafeInteger) || offset !== size ||
          (total !== null && total !== partTotal) || length > partTotal - offset ||
          (length === 0 && partTotal !== 0) || (partTotal > 0 && (!partEtag ||
            partEtag.replace(/^"|"$/g, "") !== expectedEtag || (etag && partEtag !== etag)))) {
        throw new Error("Dosya parçası doğrulanamadı; yedek tamamlanmadı.");
      }
      total = partTotal;
      etag = partEtag;
      let received = 0;
      const counter = new TransformStream({
        transform(chunk, controller) {
          received += chunk.byteLength;
          hash.update(chunk);
          controller.enqueue(chunk);
        },
      });
      await response.body.pipeThrough(counter).pipeTo(writer, { preventClose: true, signal });
      if (received !== length) throw new Error("İndirilen dosyanın boyutu uyuşmuyor; yedek tamamlanmadı.");
      size += received;
    } while (size < total);
    if ((Number.isSafeInteger(Number(item.expectedSize)) && Number(item.expectedSize) > 0 && size !== Number(item.expectedSize)) ||
        (Number.isSafeInteger(item.storageSize) && item.storageSize >= 0 && size !== item.storageSize)) {
      throw new Error("İndirilen dosyanın boyutu uyuşmuyor; yedek tamamlanmadı.");
    }
    signal?.throwIfAborted();
    await writer.close();
  } catch (error) {
    await writer.abort(error).catch((abortError) => console.error("Yedek dosyası kapatılamadı:", abortError));
    throw error;
  }
  return { size, sha256: bytesToHex(hash.digest()) };
}

export async function createRecordBackup(parent, { listPage, listStoragePage, getBucket, fetchFile, onProgress = () => {}, signal }) {
  signal?.throwIfAborted();
  const started = new Date();
  const name = `mod-display-${started.toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}`;
  const root = await parent.getDirectoryHandle(name, { create: true });
  const dataDirectory = await root.getDirectoryHandle("veriler", { create: true });
  const fileDirectory = await root.getDirectoryHandle("dosyalar", { create: true });
  const files = new Map();
  const snapshots = {};
  const tableHashes = {};

  for (const table of BACKUP_TABLES) {
    signal?.throwIfAborted();
    onProgress(`${table} kayıtları alınıyor...`);
    const file = await dataDirectory.getFileHandle(`${table}.json`, { create: true });
    const writer = await file.createWritable();
    const hash = sha256.create();
    const write = (value) => {
      hash.update(encoder.encode(value));
      return writer.write(value);
    };
    let first = true;
    try {
      await write("[");
      snapshots[table] = await readPages(table, listPage, async (rows) => {
        collectFiles(table, rows, files);
        for (const row of rows) {
          signal?.throwIfAborted();
          await write(`${first ? "" : ","}\n${JSON.stringify(row)}`);
          first = false;
        }
      }, signal);
      signal?.throwIfAborted();
      await write("\n]\n");
      await writer.close();
      tableHashes[table] = bytesToHex(hash.digest());
    } catch (error) {
      await writer.abort(error).catch((abortError) => console.error("Yedek tablosu kapatılamadı:", abortError));
      throw error;
    }
  }

  onProgress("Dosya alanları listeleniyor...");
  const references = files;
  const inventory = new Map();
  const storageSnapshot = await readStorage(listStoragePage, getBucket, (bucket, path, object) => {
    const key = `${bucket}\0${path}`;
    const reference = references.get(key);
    inventory.set(key, {
      ...reference, kind: "storage", bucket, path,
      storageSize: object.metadata?.size,
      storageObject: object,
    });
  }, signal);
  for (const key of references.keys()) {
    if (!inventory.has(key)) throw new Error("Bir kayda bağlı dosya dosya alanında bulunamadı; yedek tamamlanmadı.");
  }

  const savedFiles = [];
  let index = 0;
  for (const item of inventory.values()) {
    signal?.throwIfAborted();
    index += 1;
    onProgress(`Dosyalar indiriliyor: ${index} / ${inventory.size}`);
    const extension = item.path.match(/\.([a-z0-9]{1,6})$/i)?.[1]?.toLowerCase() || "bin";
    const filename = `${String(index).padStart(6, "0")}.${extension}`;
    const saved = await writeDownload(fileDirectory, filename, item, fetchFile, signal);
    savedFiles.push({
      bucket: item.bucket,
      original_path: item.path,
      original_name: item.originalName || null,
      local_file: `dosyalar/${filename}`,
      size: saved.size,
      sha256: saved.sha256,
      storage_object: item.storageObject,
    });
  }

  for (const table of BACKUP_TABLES) {
    signal?.throwIfAborted();
    onProgress(`${table} kayıtları doğrulanıyor...`);
    const current = await readPages(table, listPage, undefined, signal);
    if (current.total !== snapshots[table].total ||
        JSON.stringify(current.hashes) !== JSON.stringify(snapshots[table].hashes)) {
      throw new Error(`${table} kayıtları yedekleme sırasında değişti. Veri girişini durdurup tekrar deneyin.`);
    }
  }
  onProgress("Dosya alanları doğrulanıyor...");
  const currentStorage = await readStorage(listStoragePage, getBucket, undefined, signal);
  if (currentStorage.hash !== storageSnapshot.hash) {
    throw new Error("Dosya alanları yedekleme sırasında değişti. Dosya işlemlerini durdurup tekrar deneyin.");
  }
  const manifest = {
    format: 1,
    started_utc: started.toISOString(),
    completed_utc: new Date().toISOString(),
    tables: Object.fromEntries(BACKUP_TABLES.map((table) => [table, snapshots[table].total])),
    table_sha256: tableHashes,
    storage: { scope: "application_bucket_current_objects", buckets: storageSnapshot.buckets },
    files: savedFiles,
  };
  await writeText(root, "BASARILI.json", JSON.stringify(manifest, null, 2), signal);
  return { name, manifest };
}
