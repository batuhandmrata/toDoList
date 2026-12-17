import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { backupStorage } from "./storage-backup.mjs";

const baseUrl = "https://abcdefghijklmnopqrst.supabase.co";
const object = {
  key: "photos/item.png",
  id: "object-id",
  updated_at: "2026-01-01T00:00:00.000Z",
  metadata: { size: 3, eTag: '"version"' },
};

async function root(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "storage-backup-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function fakeStorage({ changedInventory = false, foreignUrl = false } = {}) {
  let lists = 0;
  return {
    storage: {
      async getBucket(bucket) { return { data: { id: bucket }, error: null }; },
      from(bucket) {
        return {
          async listV2() {
            lists += 1;
            const changed = changedInventory && lists > 2;
            return { data: {
              objects: bucket === "mod-display-products" ? [{ ...object, id: changed ? "changed" : object.id }] : [],
              folders: [],
              hasNext: false,
            }, error: null };
          },
          async createSignedUrl() {
            return { data: { signedUrl: `${foreignUrl ? "https://wrong.example" : baseUrl}/file?token=hidden` } };
          },
        };
      },
    },
  };
}

test("Storage dosyalari iki kez okunur ve ozeti ile envantere kaydedilir", async (t) => {
  const directory = await root(t);
  let downloads = 0;
  const result = await backupStorage(fakeStorage(), baseUrl, directory, async () => {
    downloads += 1;
    return new Response("abc", { headers: { etag: '"version"' } });
  });
  assert.equal(downloads, 2);
  assert.equal(result.files.length, 1);
  assert.equal(result.buckets[0].count, 1);
  const saved = await readFile(path.join(directory, result.files[0].bucket, result.files[0].localName), "utf8");
  assert.equal(saved, "abc");
  assert.equal(JSON.parse(await readFile(path.join(directory, "ENVANTER.json"), "utf8")).files[0].key, object.key);
});

test("degisen dosya veya envanter basari envanterini olusturmaz", async (t) => {
  const directory = await root(t);
  let downloads = 0;
  await assert.rejects(backupStorage(fakeStorage(), baseUrl, directory, async () => {
    downloads += 1;
    return new Response(downloads === 1 ? "abc" : "xyz", { headers: { etag: '"version"' } });
  }), /dogrulanamadi/);
  assert.equal((await readdir(directory)).includes("ENVANTER.json"), false);

  const otherDirectory = await root(t);
  await assert.rejects(backupStorage(fakeStorage({ changedInventory: true }), baseUrl, otherDirectory,
    async () => new Response("abc", { headers: { etag: '"version"' } })), /envanteri degisti/);
  assert.equal((await readdir(otherDirectory)).includes("ENVANTER.json"), false);
});

test("baska bir domaine ait imzali adres okunmaz", async (t) => {
  const directory = await root(t);
  let fetched = false;
  await assert.rejects(backupStorage(fakeStorage({ foreignUrl: true }), baseUrl, directory, async () => {
    fetched = true;
  }), /proje ile eslesmiyor/);
  assert.equal(fetched, false);
});

test("sayfalanan dosyalar alinir; tekrarlayan imlec reddedilir", async (t) => {
  const directory = await root(t);
  const client = fakeStorage();
  const originalFrom = client.storage.from;
  client.storage.from = (bucket) => {
    const api = originalFrom(bucket);
    if (bucket === "mod-display-products") {
      api.listV2 = async (options) => options.cursor
        ? { data: { objects: [], folders: [], hasNext: false } }
        : { data: { objects: [object], folders: [], hasNext: true, nextCursor: "next" } };
    }
    return api;
  };
  const result = await backupStorage(client, baseUrl, directory,
    async () => new Response("abc", { headers: { etag: '"version"' } }));
  assert.equal(result.files.length, 1);

  const otherDirectory = await root(t);
  client.storage.from = (bucket) => {
    const api = originalFrom(bucket);
    if (bucket === "mod-display-products") {
      api.listV2 = async () => ({ data: { objects: [object], folders: [], hasNext: true, nextCursor: "same" } });
    }
    return api;
  };
  await assert.rejects(backupStorage(client, baseUrl, otherDirectory), /envanteri/);
});
