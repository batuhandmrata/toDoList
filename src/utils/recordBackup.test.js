import assert from "node:assert/strict";
import { test } from "node:test";
import { Buffer } from "node:buffer";
import { createRecordBackup } from "./recordBackup.js";
import { inspectRecordBackup } from "./inspectRecordBackup.js";

class Directory {
  constructor() {
    this.directories = new Map();
    this.files = new Map();
  }

  async getDirectoryHandle(name, options) {
    if (!this.directories.has(name) && !options?.create) throw new Error("not found");
    if (!this.directories.has(name)) this.directories.set(name, new Directory());
    return this.directories.get(name);
  }

  async getFileHandle(name, options) {
    if (!this.files.has(name) && !options?.create) throw new Error("not found");
    return {
      getFile: async () => new Blob([this.files.get(name)]),
      createWritable: async () => {
        const chunks = [];
        const stream = new WritableStream({
          write(value) { chunks.push(Buffer.from(value)); },
          close: () => { this.files.set(name, Buffer.concat(chunks).toString()); },
        });
        let writer;
        stream.write = (value) => { writer ||= stream.getWriter(); return writer.write(value); };
        stream.close = () => writer ? writer.close() : WritableStream.prototype.close.call(stream);
        stream.abort = (error) => writer ? writer.abort(error) : WritableStream.prototype.abort.call(stream, error);
        return stream;
      },
    };
  }

  async removeEntry(name) {
    if (!this.files.delete(name)) throw new Error("not found");
  }
}

function storageObject(name, mimetype = "application/octet-stream") {
  return { name, id: name, updated_at: "2026-01-01T00:00:00Z", metadata: { size: 3, mimetype, eTag: '"version"' } };
}

function fixture() {
  const records = {
    orders: [
      { id: "order-1", photo_1_path: "user/photo.webp" },
      { id: "order-2", photo_1_path: "user/photo.webp" },
    ],
    samples: [{ id: "sample-1" }],
    production_logs: [{ id: "log-1", description: "note" }],
    order_materials: [],
    sample_materials: [],
    record_attachments: [{ id: "file-1", storage_path: "user/document.pdf", file_name: "drawing.pdf", file_size: 3 }],
  };
  const parent = new Directory();
  const objects = {
    "mod-display-products": [storageObject("user/photo.webp", "image/webp")],
    "mod-display-documents": [storageObject("user/document.pdf", "application/pdf")],
  };
  const listPage = async (table, offset) => ({ rows: records[table].slice(offset, offset + 1), total: records[table].length });
  const getBucket = async (bucket) => ({ id: bucket, public: false });
  const listStoragePage = async (bucket, cursor) => {
    const offset = cursor === null ? 0 : Number(cursor);
    return { objects: objects[bucket].slice(offset, offset + 1), nextCursor: offset + 1 < objects[bucket].length ? String(offset + 1) : null };
  };
  const fetchFile = async () => new Response(new Uint8Array([65, 66, 67]), {
    headers: { "x-backup-offset": "0", "x-backup-length": "3", "x-backup-total": "3", "x-backup-etag": '"version"' },
  });
  return { records, objects, parent, listPage, getBucket, listStoragePage, fetchFile };
}

test("tum sayfalari ve benzersiz bagli dosyalari secer, son kontrol sonrasi manifest yazar", async () => {
  const { records, parent, ...dependencies } = fixture();
  const result = await createRecordBackup(parent, { ...dependencies, signal: new AbortController().signal });
  const root = parent.directories.get(result.name);
  const data = root.directories.get("veriler");
  assert.deepEqual(JSON.parse(data.files.get("orders.json")), records.orders);
  assert.deepEqual(JSON.parse(data.files.get("production_logs.json")), records.production_logs);
  assert.equal(root.directories.get("dosyalar").files.size, 2);
  assert.equal(result.manifest.tables.orders, 2);
  assert.equal(result.manifest.files.length, 2);
  assert.equal(result.manifest.files[1].original_name, "drawing.pdf");
  assert.equal(result.manifest.storage.buckets[0].object_count, 1);
  assert(root.files.has("BASARILI.json"));
});

test("sayfalanan ic ice ve kayitsiz dosyalar da yedeklenir", async () => {
  const data = fixture();
  data.objects["mod-display-products"].push(storageObject("user/orphan/nested.webp"));
  data.objects["mod-display-documents"].push(storageObject("orphan/technical.pdf"));
  const result = await createRecordBackup(data.parent, data);
  assert.equal(result.manifest.files.length, 4);
  assert(result.manifest.files.some((item) => item.original_path === "orphan/technical.pdf"));
  assert(result.manifest.files.some((item) => item.original_path === "user/orphan/nested.webp"));
  assert.equal((await inspectRecordBackup(data.parent.directories.get(result.name))).hasStorageInventory, true);
});

test("kayip referans, degisen envanter veya tekrarlayan sayfa yedegi tamamlamaz", async () => {
  const missing = fixture();
  missing.objects["mod-display-products"] = [];
  await assert.rejects(createRecordBackup(missing.parent, missing), /bağlı dosya/);
  assert.equal([...missing.parent.directories.values()][0].files.has("BASARILI.json"), false);

  const changed = fixture();
  let calls = 0;
  const listStoragePage = async (bucket, cursor) => {
    if (bucket === "mod-display-products" && ++calls === 2) changed.objects[bucket].push(storageObject("new.webp"));
    return changed.listStoragePage(bucket, cursor);
  };
  await assert.rejects(createRecordBackup(changed.parent, { ...changed, listStoragePage }), /değişti/);
  assert.equal([...changed.parent.directories.values()][0].files.has("BASARILI.json"), false);

  const broken = fixture();
  await assert.rejects(createRecordBackup(broken.parent, { ...broken,
    listStoragePage: async () => ({ objects: [storageObject("one")], nextCursor: "same" }),
  }), /geçersiz/);
  assert.equal([...broken.parent.directories.values()][0].files.has("BASARILI.json"), false);

  const unsupported = fixture();
  unsupported.objects["mod-display-products"].push(storageObject("folder/file#part.webp"));
  await assert.rejects(createRecordBackup(unsupported.parent, unsupported), /desteklenmeyen/);
  assert.equal([...unsupported.parent.directories.values()][0].files.has("BASARILI.json"), false);
});

test("bos dosya alanlari ve eski envantersiz bicim incelenir", async () => {
  const data = fixture();
  data.records.orders = [];
  data.records.record_attachments = [];
  data.objects["mod-display-products"] = [];
  data.objects["mod-display-documents"] = [];
  const result = await createRecordBackup(data.parent, data);
  const root = data.parent.directories.get(result.name);
  assert.equal(result.manifest.files.length, 0);
  assert.equal((await inspectRecordBackup(root)).hasStorageInventory, true);
  delete result.manifest.storage;
  root.files.set("BASARILI.json", JSON.stringify(result.manifest));
  assert.equal((await inspectRecordBackup(root)).hasStorageInventory, false);
});

test("eksik dosya veya degisen kayit basarili yedek olarak isaretlenmez", async () => {
  const missing = fixture();
  await assert.rejects(createRecordBackup(missing.parent, { ...missing, fetchFile: async () => new Response(null, { status: 404 }) }), /indirilemedi/);
  assert.equal([...missing.parent.directories.values()][0].files.has("BASARILI.json"), false);

  const changed = fixture();
  let orderReads = 0;
  const listPage = async (table, offset) => {
    const result = await changed.listPage(table, offset);
    if (table === "orders" && ++orderReads > 2) {
      return { ...result, rows: result.rows.map((row) => ({ ...row, notes: "changed" })) };
    }
    return result;
  };
  await assert.rejects(createRecordBackup(changed.parent, { ...changed, listPage }), /değişti/);
  assert.equal([...changed.parent.directories.values()][0].files.has("BASARILI.json"), false);
});

test("dosya boyutu kayitla uyusmazsa basari isareti yazilmaz", async () => {
  const data = fixture();
  data.records.record_attachments[0].file_size = 4;
  await assert.rejects(createRecordBackup(data.parent, data), /boyutu uyuşmuyor/);
  assert.equal([...data.parent.directories.values()][0].files.has("BASARILI.json"), false);
});

test("dosya parcalari dogru sirayla indirilir ve surum degisikligi reddedilir", async () => {
  const data = fixture();
  const fetchFile = async (_item, offset, etag) => {
    if (offset > 0) assert.equal(etag, '"version"');
    const bytes = offset ? new Uint8Array([67]) : new Uint8Array([65, 66]);
    return new Response(bytes, { headers: {
      "x-backup-offset": String(offset), "x-backup-length": String(bytes.length),
      "x-backup-total": "3", "x-backup-etag": '"version"',
    } });
  };
  const result = await createRecordBackup(data.parent, { ...data, fetchFile });
  assert.equal(result.manifest.files.length, 2);
  const changed = fixture();
  const inconsistent = async (item, offset, etag) => {
    const response = await fetchFile(item, offset, etag);
    if (offset) response.headers.set("x-backup-etag", '"changed"');
    return response;
  };
  await assert.rejects(createRecordBackup(changed.parent, { ...changed, fetchFile: inconsistent }), /doğrulanamadı/);
  assert.equal([...changed.parent.directories.values()][0].files.has("BASARILI.json"), false);
  const replaced = fixture();
  replaced.objects["mod-display-products"][0].metadata.eTag = '"old-version"';
  await assert.rejects(createRecordBackup(replaced.parent, replaced), /doğrulanamadı/);
  assert.equal([...replaced.parent.directories.values()][0].files.has("BASARILI.json"), false);
});

test("yedek ozetleri kontrol edilir; eski bicim incelenir, eksik veya bozuk dosya reddedilir", async () => {
  const data = fixture();
  const result = await createRecordBackup(data.parent, data);
  const root = data.parent.directories.get(result.name);
  const preview = await inspectRecordBackup(root);
  assert.equal(preview.orders, 2);
  assert.equal(preview.samples, 1);
  assert.equal(preview.files, 2);
  assert.equal(preview.hasHashes, true);
  const damagedInventory = JSON.parse(root.files.get("BASARILI.json"));
  damagedInventory.storage.buckets[0].object_count += 1;
  root.files.set("BASARILI.json", JSON.stringify(damagedInventory));
  await assert.rejects(inspectRecordBackup(root), /sayıları uyuşmuyor/);
  root.files.set("BASARILI.json", JSON.stringify(result.manifest));
  const files = root.directories.get("dosyalar").files;
  const firstFile = [...files.keys()][0];
  files.set(firstFile, "XYZ");
  await assert.rejects(inspectRecordBackup(root), /bütünlük kontrolü başarısız/);
  files.set(firstFile, "ABC");
  const manifest = JSON.parse(root.files.get("BASARILI.json"));
  delete manifest.table_sha256;
  for (const file of manifest.files) delete file.sha256;
  root.files.set("BASARILI.json", JSON.stringify(manifest));
  assert.equal((await inspectRecordBackup(root)).hasHashes, false);
  files.delete(firstFile);
  await assert.rejects(inspectRecordBackup(root), /bulunamadı/);
  root.directories.get("veriler").files.set("orders.json", "{");
  await assert.rejects(inspectRecordBackup(root), /eksik veya okunamıyor/);
});

test("iptal veya basari isareti yazma hatasi yedegi tamamlanmis gostermemeli", async () => {
  const cancelled = fixture();
  const controller = new AbortController();
  await assert.rejects(createRecordBackup(cancelled.parent, {
    ...cancelled,
    signal: controller.signal,
    onProgress: (message) => { if (message.includes("doğrulanıyor")) controller.abort(); },
  }), { name: "AbortError" });
  assert.equal([...cancelled.parent.directories.values()][0].files.has("BASARILI.json"), false);

  const failed = fixture();
  const getRoot = failed.parent.getDirectoryHandle.bind(failed.parent);
  failed.parent.getDirectoryHandle = async (...args) => {
    const root = await getRoot(...args);
    const getFile = root.getFileHandle.bind(root);
    root.getFileHandle = async (name, options) => {
      if (name !== "BASARILI.json") return getFile(name, options);
      root.files.set(name, "");
      return { createWritable: async () => { throw new Error("write refused"); } };
    };
    return root;
  };
  await assert.rejects(createRecordBackup(failed.parent, failed), /write refused/);
  assert.equal([...failed.parent.directories.values()][0].files.has("BASARILI.json"), false);
});
