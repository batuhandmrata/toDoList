import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let server;
let records;
let client;
let rows;
let updates;
let failUpdate;
let failDelete = false;

before(async () => {
  server = await createServer({
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    logLevel: "silent",
    define: {
      "import.meta.env.SUPABASE_URL": JSON.stringify("http://127.0.0.1:4175"),
      "import.meta.env.SUPABASE_ANON_KEY": JSON.stringify("test-key"),
    },
  });
  records = await server.ssrLoadModule("/src/data/records.js");
  ({ supabase: client } = await server.ssrLoadModule("/src/supabaseClient.js"));
  client.auth.getSession = async () => ({ data: { session: { user: { id: "test" } } }, error: null });
  client.from = (table) => {
    let action = "select";
    let payload;
    let range;
    const filters = [];
    function execute() {
      if (action === "update" && failUpdate) {
        return { data: null, error: { code: "42501", message: "denied" } };
      }
      if (action === "delete" && failDelete) {
        return { data: null, error: { code: "42501", message: "denied" } };
      }
      let matches = rows[table].filter((row) => filters.every(([key, value]) => row[key] === value));
      if (action === "insert") {
        matches = [{ ...payload, id: "new" }];
        rows[table].push(...matches);
      } else if (action === "update") {
        updates.push({ ...payload });
        matches.forEach((row) => Object.assign(row, payload));
      } else if (action === "delete") {
        rows[table] = rows[table].filter((row) => !matches.includes(row));
      }
      const count = matches.length;
      if (range) matches = matches.slice(range[0], range[1] + 1);
      return { data: matches.map((row) => ({ ...row })), error: null, count };
    }
    const builder = {
      select: () => builder,
      order: () => builder,
      range: (start, end) => { range = [start, end]; return builder; },
      eq: (key, value) => { filters.push([key, value]); return builder; },
      update: (value) => { action = "update"; payload = value; return builder; },
      insert: (value) => { action = "insert"; payload = value; return builder; },
      delete: () => { action = "delete"; return builder; },
      single: async () => { const result = execute(); return { ...result, data: result.data?.[0] ?? null }; },
      maybeSingle: async () => { const result = execute(); return { ...result, data: result.data?.[0] ?? null }; },
      then: (resolve) => resolve(execute()),
    };
    return builder;
  };
});

test("tek kayıt güncellenirken mevcut ve silinmiş kayıtlar ayırt edilir", async () => {
  rows = { orders: [{ id: "order", status: "Bekliyor" }], samples: [] };
  assert.equal((await records.loadRecord("orders", "order")).id, "order");
  assert.equal(await records.loadRecord("orders", "deleted"), null);
});

test("dosya sayıları sayfalar arasında sipariş ve numunelere göre hesaplanır", async () => {
  rows = {
    record_attachments: Array.from({ length: 1001 }, (_, index) => ({
      id: String(index),
      order_id: index < 600 ? "order" : null,
      sample_id: index < 600 ? null : "sample",
    })),
  };
  assert.deepEqual(await records.loadAttachmentCounts(), {
    "orders-order": 600,
    "samples-sample": 401,
  });
  rows.record_attachments = [];
  assert.deepEqual(await records.loadAttachmentCounts(), {});
});

after(async () => {
  await server?.close();
});

test("sipariş malzemesinde müşteri tedariki kaydedilir ve bağımsız güncellenir", async () => {
  rows = { order_materials: [], sample_materials: [] };
  updates = [];
  failUpdate = false;
  const [created] = await records.saveMaterialRows("orders", "order", [{
    part_name: "Tel", quantity: 3, is_customer_supplied: true,
  }]);
  assert.equal(created.is_customer_supplied, true);
  assert.equal(created.is_ordered, false);
  assert.equal(created.is_received, false);

  const [edited] = await records.saveMaterialRows("orders", "order", [{ ...created, part_name: "Çelik tel" }]);
  assert.equal(edited.is_customer_supplied, true);
  assert.equal(edited.part_name, "Çelik tel");
  updates = [];
  await records.updateMaterialSupplyStatus("orders", created.id, "is_customer_supplied", false);
  assert.equal(rows.order_materials[0].is_customer_supplied, false);
  assert.equal("is_ordered" in updates[0], false);
  assert.equal("is_received" in updates[0], false);
});

test("numune malzemesine siparişe özel alanlar gönderilmez", async () => {
  rows = { order_materials: [], sample_materials: [] };
  updates = [];
  failUpdate = false;
  const [created] = await records.saveMaterialRows("samples", "sample", [{
    part_name: "Tel", quantity: 1, is_customer_supplied: true,
  }]);
  assert.equal("is_customer_supplied" in created, false);
  assert.equal("is_ordered" in created, false);
  assert.equal("is_received" in created, false);
});

test("müşteri tedarikli malzeme sipariş verilmeden teslim alınabilir ve düzenlemede korunur", async () => {
  rows = { order_materials: [], sample_materials: [] };
  updates = [];
  failUpdate = false;
  const [created] = await records.saveMaterialRows("orders", "order", [{
    part_name: "Tel", quantity: 1, is_customer_supplied: true,
  }]);

  await records.updateMaterialSupplyStatus("orders", created.id, "is_received", true);
  assert.equal(rows.order_materials[0].is_ordered, false);
  assert.equal(rows.order_materials[0].is_received, true);
  assert.equal("is_ordered" in updates[0], false);

  const [edited] = await records.saveMaterialRows("orders", "order", [{
    ...rows.order_materials[0], part_name: "Çelik tel",
  }]);
  assert.equal(edited.is_received, true);
  assert.equal(edited.is_ordered, false);
});

test("stokta olan malzeme sipariş ve müşteri tedarikinden bağımsız korunur", async () => {
  rows = { order_materials: [], sample_materials: [] };
  updates = [];
  failUpdate = false;
  const [created] = await records.saveMaterialRows("orders", "order", [{
    part_name: "Tel", quantity: 1, is_received: true,
  }]);
  assert.equal(created.is_received, true);
  assert.equal(created.is_ordered, false);
  assert.equal(created.is_customer_supplied, false);
  await records.updateMaterialSupplyStatus("orders", created.id, "is_ordered", false);
  assert.equal(rows.order_materials[0].is_received, true);
});

test("tedarik işareti kaydedilemediğinde hata döndürülür", async () => {
  rows = { order_materials: [{ id: "existing", is_customer_supplied: false }], sample_materials: [] };
  updates = [];
  failUpdate = true;
  await assert.rejects(
    records.updateMaterialSupplyStatus("orders", "existing", "is_customer_supplied", true),
    /RLS politikası/
  );
  assert.equal(rows.order_materials[0].is_customer_supplied, false);
});

test("sipariş silinemediğinde ilişkili veriler ve dosyalar silinmez", async () => {
  rows = {
    orders: [{ id: "order", photo_1_path: "user/orders/order/photo.webp" }],
    record_attachments: [{ order_id: "order", storage_path: "user/orders/order/doc.pdf" }],
    order_materials: [{ order_id: "order", id: "material" }],
    production_logs: [{ order_id: "order", id: "log" }],
  };
  let storageCalls = 0;
  client.storage.from = () => ({ remove: async () => { storageCalls += 1; return { error: null }; } });
  failDelete = true;
  await assert.rejects(records.deleteRecord("orders", "order"), /RLS politikası/);
  failDelete = false;
  assert.equal(rows.order_materials.length, 1);
  assert.equal(rows.production_logs.length, 1);
  assert.equal(rows.record_attachments.length, 1);
  assert.equal(storageCalls, 0);
});

test("sipariş silindikten sonra dosya temizleme hatası bildirilir", async () => {
  rows = {
    orders: [{ id: "order", photo_1_path: "user/orders/order/photo.webp" }],
    record_attachments: [],
  };
  client.storage.from = () => ({ remove: async () => ({ error: { message: "denied" } }) });
  const result = await records.deleteRecord("orders", "order");
  assert.equal(rows.orders.length, 0);
  assert.match(result.cleanupErrors[0], /denied/);
});
