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
const userId = "22222222-2222-4222-8222-222222222222";
const sessionId = "11111111-1111-4111-8111-111111111111";
const accessToken = `header.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString("base64url")}.signature`;
const cookie = `__Host-mod-backup-admin=${"a".repeat(43)}`;

function harness({ email = env.MODDISPLAY_AUTH_EMAIL, validToken = true, dbError = false, admin = true, rows = [{ id: "record" }], storageHandler, listing } = {}) {
  const calls = [];
  const service = {
    rpc(name) {
      calls.push(["rpc", name]);
      return Promise.resolve({ data: admin ? new Date(Date.now() + 60000).toISOString() : null, error: null });
    },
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
      getBucket: async (bucket) => ({ data: { id: bucket }, error: null }),
      from(bucket) {
        return {
          listV2: async (options) => {
            calls.push(["list", bucket, options]);
            return listing || { data: { objects: [{ name: "unlinked/file.pdf" }], folders: [], hasNext: false }, error: null };
          },
          createSignedUrl: async (value, seconds) => {
            calls.push(["sign", bucket, value, seconds]);
            return { data: { signedUrl: "https://storage.test/signed" }, error: null };
          },
        };
      },
    },
  };
  const makeClient = (_url, key) => {
    if (key === env.SUPABASE_ANON_KEY) {
      return { auth: { getUser: async () => ({ data: { user: validToken ? { email, id: userId } : null }, error: validToken ? null : {} }) } };
    }
    calls.push(["privileged"]);
    return service;
  };
  const fetchStorage = async (_url, options) => {
    calls.push(["fetch", options.headers]);
    if (storageHandler) return storageHandler(options);
    return new Response(new Uint8Array([65, 66, 67]), {
      status: 206, headers: { "content-range": "bytes 0-2/3", etag: '"file-version"' },
    });
  };
  return { calls, handler: createBackupHandler({ makeClient, env, fetchStorage }) };
}

function request(body, token = accessToken, origin = "https://app.test", adminCookie = cookie) {
  return new Request("https://app.test/.netlify/functions/backup", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, origin, cookie: adminCookie },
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
  assert.equal((await handler(request({ action: "check" }, accessToken, "https://other.test"))).status, 403);
  assert.equal(calls.length, 0);
});

test("yonetici oturumu olmayan veya suresi dolmus kullanici yedek verilerini alamaz", async () => {
  const { handler, calls } = harness();
  for (const body of [
    { action: "rows", table: "orders", offset: 0 },
    { action: "bucket", bucket: "mod-display-products" },
    { action: "storage", bucket: "mod-display-products", cursor: null },
    { action: "file", kind: "storage", bucket: "mod-display-products", path: "unlinked/file", offset: 0 },
  ]) {
    assert.equal((await handler(request(body, accessToken, "https://app.test", ""))).status, 403);
  }
  assert.equal(calls.some(([type]) => type === "from"), false);
  assert.equal(calls.some(([type]) => type === "list" || type === "sign"), false);
  assert.equal((await harness({ admin: false }).handler(request({ action: "check" }))).status, 403);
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

test("yalnizca izinli alanlardaki dosyalar sunucudan aktarilir", async () => {
  const { handler, calls } = harness();
  const base = { action: "file", kind: "storage", bucket: "mod-display-products", offset: 0 };
  assert.equal((await handler(request({ ...base, bucket: "private-other", path: "other/private.webp" }))).status, 400);
  assert.equal((await handler(request({ ...base, path: "../mod-display-documents/private.pdf" }))).status, 400);
  assert.equal((await handler(request({ ...base, path: "file.pdf?ignored" }))).status, 400);
  assert.equal(calls.some(([type]) => type === "sign"), false);
  const response = await handler(request({ ...base, path: "unlinked/photo.webp" }));
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ABC");
  assert.equal(response.headers.get("x-backup-total"), "3");
  assert(calls.some((call) => call[0] === "sign" && call[1] === "mod-display-products" && call[3] === 30));
  assert(calls.some((call) => call[0] === "fetch" && call[1].Range === "bytes=0-4194303"));
  assert.equal((await handler(request({ ...base, path: "user/photo.webp", kind: "photo" }))).status, 400);
});

test("iki izinli dosya alani sayfalanir ve eksik cursor reddedilir", async () => {
  const { handler, calls } = harness();
  assert.equal((await handler(request({ action: "bucket", bucket: "mod-display-documents" }))).status, 200);
  const response = await handler(request({ action: "storage", bucket: "mod-display-documents", cursor: "next" }));
  assert.deepEqual(await response.json(), { objects: [{ name: "unlinked/file.pdf" }], nextCursor: null });
  assert(calls.some(([type, bucket, options]) => type === "list" && bucket === "mod-display-documents" &&
    options.cursor === "next" && options.with_delimiter === false));
  assert.equal((await handler(request({ action: "storage", bucket: "other", cursor: null }))).status, 400);
  const broken = harness({ listing: { data: { objects: [], folders: [], hasNext: true }, error: null } });
  assert.equal((await broken.handler(request({ action: "storage", bucket: "mod-display-products", cursor: null }))).status, 502);
});

test("dosya parcalari yetkili istekle okunur ve degisen surum reddedilir", async () => {
  const { handler, calls } = harness({ storageHandler: () => new Response(new Uint8Array([68, 69]), {
    status: 206, headers: { "content-range": "bytes 3-4/5", etag: '"version"' },
  }) });
  const body = { action: "file", kind: "storage", bucket: "mod-display-products", path: "user/photo.webp", offset: 3, etag: '"version"' };
  const result = await handler(request(body));
  assert.equal(await result.text(), "DE");
  assert.equal(result.headers.get("x-backup-offset"), "3");
  assert(calls.some((call) => call[0] === "fetch" && call[1]["If-Match"] === '"version"'));
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.equal((await handler(request({ ...body, etag: '"other"' }))).status, 502);
  } finally {
    console.error = originalError;
  }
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
