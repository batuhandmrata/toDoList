import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";
import { createBackupHandler } from "./functions/backup.mjs";

const env = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "public",
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test",
  MODDISPLAY_AUTH_EMAIL: "shared@example.test",
};

function harness({ email = env.MODDISPLAY_AUTH_EMAIL, validToken = true, dbError = false, rows = [{ id: "record" }] } = {}) {
  const calls = [];
  const service = {
    from(table) {
      calls.push(["from", table]);
      const builder = {
        select(column, options) { calls.push(["select", column, options]); return builder; },
        order(column) { calls.push(["order", column]); return builder; },
        range(start, end) {
          calls.push(["range", start, end]);
          return Promise.resolve({ data: rows, count: rows.length, error: dbError ? {} : null });
        },
        eq(column, value) { calls.push(["eq", column, value]); return builder; },
        maybeSingle() { return Promise.resolve({ data: { photo_1_path: "user/photo.webp", storage_path: "user/file.pdf" }, error: null }); },
        then(resolve) { return resolve({ error: dbError ? {} : null }); },
      };
      return builder;
    },
    storage: {
      from(bucket) {
        return { createSignedUrl: async (value, seconds) => {
          calls.push(["sign", bucket, value, seconds]);
          return { data: { signedUrl: "https://storage.test/signed" }, error: null };
        } };
      },
    },
  };
  const makeClient = (_url, key) => {
    if (key === env.SUPABASE_ANON_KEY) {
      return { auth: { getUser: async () => ({ data: { user: validToken ? { email } : null }, error: validToken ? null : {} }) } };
    }
    calls.push(["privileged"]);
    return service;
  };
  return { calls, handler: createBackupHandler({ makeClient, env }) };
}

function request(body, token = "valid", origin = "https://app.test") {
  return new Request("https://app.test/.netlify/functions/backup", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, origin },
    body: JSON.stringify(body),
  });
}

test("oturum ve ortak hesap dogrulanmadan ayri yetkili istemci acilmaz", async () => {
  for (const settings of [{ validToken: false }, { email: "other@example.test" }]) {
    const { handler, calls } = harness(settings);
    assert.equal((await handler(request({ action: "check" }))).status, 401);
    assert.equal(calls.some(([type]) => type === "privileged"), false);
  }
  const { handler, calls } = harness();
  assert.equal((await handler(request({ action: "check" }, "valid", "https://other.test"))).status, 403);
  assert.equal(calls.length, 0);
});

test("yalnizca izin verilen tablolar sayfalanir ve servis hatalari bildirilir", async () => {
  const { handler, calls } = harness();
  assert.equal((await handler(request({ action: "check" }))).status, 200);
  const result = await handler(request({ action: "rows", table: "orders", offset: 100 }));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { rows: [{ id: "record" }], total: 1 });
  assert(calls.some((call) => call[0] === "range" && call[1] === 100 && call[2] === 199));
  assert.equal((await handler(request({ action: "rows", table: "users", offset: 0 }))).status, 400);
  assert.equal((await handler(request({ action: "rows", table: "orders", offset: -1 }))).status, 400);
  assert.equal((await harness({ dbError: true }).handler(request({ action: "check" }))).status, 503);
});

test("yalnizca kayda bagli dosyaya gecici adres verilir", async () => {
  const { handler, calls } = harness();
  const base = { action: "file", kind: "photo", table: "orders", id: "record", slot: 1 };
  assert.equal((await handler(request({ ...base, path: "other/private.webp" }))).status, 409);
  assert.equal(calls.some(([type]) => type === "sign"), false);
  const response = await handler(request({ ...base, path: "user/photo.webp" }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { url: "https://storage.test/signed" });
  assert(calls.some((call) => call[0] === "sign" && call[1] === "mod-display-products" && call[3] === 300));
  assert.equal((await handler(request({ ...base, path: "user/photo.webp", slot: 9 }))).status, 400);
});

test("buyuk sayfalar yanit siniri icinde bolunur, tek buyuk satir acikca reddedilir", async () => {
  const rows = [{ id: "one", note: "ü".repeat(1024 * 1024) }, { id: "two", note: "ü".repeat(1024 * 1024) }];
  const response = await harness({ rows }).handler(request({ action: "rows", table: "orders", offset: 0 }));
  const page = await response.json();
  assert.equal(page.total, 2);
  assert.equal(page.rows.length, 1);
  assert(Buffer.byteLength(JSON.stringify(page)) < 4 * 1024 * 1024);
  const tooLarge = [{ id: "one", note: "ü".repeat(2 * 1024 * 1024) }];
  assert.equal((await harness({ rows: tooLarge }).handler(request({ action: "rows", table: "orders", offset: 0 }))).status, 413);
});
