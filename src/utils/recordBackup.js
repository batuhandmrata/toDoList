const TABLES = [
  "orders",
  "samples",
  "production_logs",
  "order_materials",
  "sample_materials",
  "record_attachments",
];
const encoder = new TextEncoder();

async function digest(text) {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function writeText(directory, name, text) {
  const file = await directory.getFileHandle(name, { create: true });
  const writer = await file.createWritable();
  try {
    await writer.write(text);
    await writer.close();
  } catch (error) {
    await writer.abort(error).catch((abortError) => console.error("Yedek dosyası kapatılamadı:", abortError));
    throw error;
  }
}

async function readPages(table, listPage, onPage) {
  let offset = 0;
  let total = null;
  const hashes = [];
  do {
    const page = await listPage(table, offset);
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

async function writeDownload(directory, name, response, expectedSize) {
  if (!response.ok || !response.body) throw new Error("Bir dosya indirilemedi; yedek tamamlanmadı.");
  const file = await directory.getFileHandle(name, { create: true });
  const writer = await file.createWritable();
  let size = 0;
  const counter = new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
  await response.body.pipeThrough(counter).pipeTo(writer);
  if (Number.isSafeInteger(Number(expectedSize)) && Number(expectedSize) > 0 && size !== Number(expectedSize)) {
    throw new Error("İndirilen dosyanın boyutu uyuşmuyor; yedek tamamlanmadı.");
  }
  return size;
}

export async function createRecordBackup(parent, { listPage, getFileUrl, fetchFile, onProgress = () => {} }) {
  const started = new Date();
  const name = `mod-display-${started.toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}`;
  const root = await parent.getDirectoryHandle(name, { create: true });
  const dataDirectory = await root.getDirectoryHandle("veriler", { create: true });
  const fileDirectory = await root.getDirectoryHandle("dosyalar", { create: true });
  const files = new Map();
  const snapshots = {};

  for (const table of TABLES) {
    onProgress(`${table} kayıtları alınıyor...`);
    const file = await dataDirectory.getFileHandle(`${table}.json`, { create: true });
    const writer = await file.createWritable();
    let first = true;
    try {
      await writer.write("[");
      snapshots[table] = await readPages(table, listPage, async (rows) => {
        collectFiles(table, rows, files);
        for (const row of rows) {
          await writer.write(`${first ? "" : ","}\n${JSON.stringify(row)}`);
          first = false;
        }
      });
      await writer.write("\n]\n");
      await writer.close();
    } catch (error) {
      await writer.abort(error).catch((abortError) => console.error("Yedek tablosu kapatılamadı:", abortError));
      throw error;
    }
  }

  const savedFiles = [];
  let index = 0;
  for (const item of files.values()) {
    index += 1;
    onProgress(`Dosyalar indiriliyor: ${index} / ${files.size}`);
    const extension = item.path.match(/\.([a-z0-9]{1,6})$/i)?.[1]?.toLowerCase() || "bin";
    const filename = `${String(index).padStart(6, "0")}.${extension}`;
    const url = await getFileUrl(item);
    const size = await writeDownload(fileDirectory, filename, await fetchFile(url), item.expectedSize);
    savedFiles.push({
      bucket: item.bucket,
      original_path: item.path,
      original_name: item.originalName || null,
      local_file: `dosyalar/${filename}`,
      size,
    });
  }

  for (const table of TABLES) {
    onProgress(`${table} kayıtları doğrulanıyor...`);
    const current = await readPages(table, listPage);
    if (current.total !== snapshots[table].total ||
        JSON.stringify(current.hashes) !== JSON.stringify(snapshots[table].hashes)) {
      throw new Error(`${table} kayıtları yedekleme sırasında değişti. Veri girişini durdurup tekrar deneyin.`);
    }
  }
  const manifest = {
    format: 1,
    started_utc: started.toISOString(),
    completed_utc: new Date().toISOString(),
    tables: Object.fromEntries(TABLES.map((table) => [table, snapshots[table].total])),
    files: savedFiles,
  };
  await writeText(root, "BASARILI.json", JSON.stringify(manifest, null, 2));
  return { name, manifest };
}
