import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let server;
let records;
let client;
let rows;
let updates;
let failUpdate;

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
    const filters = [];
    function execute() {
      if (action === "update" && failUpdate) {
        return { data: null, error: { code: "42501", message: "denied" } };
      }
      let matches = rows[table].filter((row) => filters.every(([key, value]) => row[key] === value));
      if (action === "insert") {
        matches = [{ ...payload, id: "new" }];
        rows[table].push(...matches);
      } else if (action === "update") {
        updates.push({ ...payload });
        matches.forEach((row) => Object.assign(row, payload));
      }
      return { data: matches.map((row) => ({ ...row })), error: null };
    }
    const builder = {
      select: () => builder,
      order: () => builder,
      eq: (key, value) => { filters.push([key, value]); return builder; },
      update: (value) => { action = "update"; payload = value; return builder; },
      insert: (value) => { action = "insert"; payload = value; return builder; },
      single: async () => { const result = execute(); return { ...result, data: result.data?.[0] ?? null }; },
      then: (resolve) => resolve(execute()),
    };
    return builder;
  };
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

test("tedarik kaynağı olmayan teslim alınmış malzeme sessizce değiştirilmez", async () => {
  rows = { order_materials: [], sample_materials: [] };
  updates = [];
  failUpdate = false;
  await assert.rejects(records.saveMaterialRows("orders", "order", [{
    part_name: "Tel", quantity: 1, is_received: true,
  }]), /sipariş edilmiş veya müşteri tedariki/);
  assert.equal(rows.order_materials.length, 0);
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
