import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let server;
let PrintOrder;
let PrintRecordList;

before(async () => {
  server = await createServer({
    configFile: false,
    plugins: [react()],
    appType: "custom",
    server: { middlewareMode: true },
    logLevel: "silent",
  });
  ({ default: PrintOrder } = await server.ssrLoadModule("/src/components/PrintOrder.jsx"));
  ({ default: PrintRecordList } = await server.ssrLoadModule("/src/components/PrintRecordList.jsx"));
});

after(async () => {
  await server?.close();
});

test("yazdırılacak listede 19 kayıttan sonraki kayıtlar da bulunur", () => {
  const items = Array.from({ length: 65 }, (_, index) => ({
    record: { id: index, order_name: `Sipariş ${index + 1}` },
  }));
  const html = renderToStaticMarkup(createElement(PrintRecordList, {
    type: "orders",
    items,
    photoUrls: {},
  }));
  assert.match(html, /Sipariş 1</);
  assert.match(html, /Sipariş 65</);
  assert.equal((html.match(/<tr>/g) || []).length, 66);
});

test("sipariş ve numune çıktısının sonunda durum ve üretim notları bulunur", () => {
  for (const [type, status, expected] of [
    ["orders", { active_stages: ["Üretimde", "Boyada"] }, "Üretimde, Boyada"],
    ["samples", { status: "Paketlemede" }, "Paketlemede"],
  ]) {
    const html = renderToStaticMarkup(createElement(PrintOrder, {
      type,
      record: { customer: "Müşteri", quantity: 10, ...status },
      materials: [{ id: 1, part_name: "Son parça", quantity: 1 }],
      photoUrls: {},
      shipments: [],
      productionNotes: [{ id: 1, description: "Son üretim notu", created_at: "2026-12-15T10:00:00Z" }],
    }));
    assert.ok(html.indexOf("Üretim Detayları") > html.indexOf("Son parça"));
    assert.ok(html.includes(expected));
    assert.ok(html.includes("Son üretim notu"));
    assert.ok(html.includes("15.12.2026 13:00"));
  }
});
