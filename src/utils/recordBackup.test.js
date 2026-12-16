import assert from "node:assert/strict";
import { test } from "node:test";
import { Buffer } from "node:buffer";
import { createRecordBackup } from "./recordBackup.js";

class Directory {
  constructor() {
    this.directories = new Map();
    this.files = new Map();
  }

  async getDirectoryHandle(name) {
    if (!this.directories.has(name)) this.directories.set(name, new Directory());
    return this.directories.get(name);
  }

  async getFileHandle(name) {
    return {
      createWritable: async () => {
        const chunks = [];
        const stream = new WritableStream({
          write(value) { chunks.push(Buffer.from(value)); },
          close: () => { this.files.set(name, Buffer.concat(chunks).toString()); },
        });
        let writer;
        stream.write = (value) => { writer ||= stream.getWriter(); return writer.write(value); };
        stream.close = () => writer.close();
        stream.abort = (error) => writer.abort(error);
        return stream;
      },
    };
  }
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
  const listPage = async (table, offset) => ({ rows: records[table].slice(offset, offset + 1), total: records[table].length });
  const getFileUrl = async (item) => `https://storage.test/${item.id}`;
  const fetchFile = async () => new Response(new Uint8Array([65, 66, 67]), { headers: { "content-length": "3" } });
  return { records, parent, listPage, getFileUrl, fetchFile };
}

test("tum sayfalari ve benzersiz bagli dosyalari secer, son kontrol sonrasi manifest yazar", async () => {
  const { records, parent, ...dependencies } = fixture();
  const result = await createRecordBackup(parent, dependencies);
  const root = parent.directories.get(result.name);
  const data = root.directories.get("veriler");
  assert.deepEqual(JSON.parse(data.files.get("orders.json")), records.orders);
  assert.deepEqual(JSON.parse(data.files.get("production_logs.json")), records.production_logs);
  assert.equal(root.directories.get("dosyalar").files.size, 2);
  assert.equal(result.manifest.tables.orders, 2);
  assert.equal(result.manifest.files.length, 2);
  assert.equal(result.manifest.files[1].original_name, "drawing.pdf");
  assert(root.files.has("BASARILI.json"));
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

test("sikistirilmis yanit boyutu yerine gercek dosya boyutu kontrol edilir", async () => {
  const data = fixture();
  const fetchFile = async () => new Response(new Uint8Array([65, 66, 67]), {
    headers: { "content-encoding": "gzip", "content-length": "1" },
  });
  const result = await createRecordBackup(data.parent, { ...data, fetchFile });
  assert.equal(result.manifest.files.length, 2);
});
