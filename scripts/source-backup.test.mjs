import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { backupSource } from "./source-backup.mjs";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "source-backup-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = path.join(root, "repo");
  const destination = path.join(root, "backup");
  await mkdir(path.join(repository, "src"), { recursive: true });
  await mkdir(destination);
  await writeFile(path.join(repository, "src", "app.js"), "current changes");
  return { repository, destination };
}

test("calisma agacindaki kaynak dosyasi kopyalanir ve mevcut dosya ezilmez", async (t) => {
  const { repository, destination } = await fixture(t);
  const listFiles = async () => ["src/app.js"];
  assert.deepEqual(await backupSource(repository, destination, listFiles), ["src/app.js"]);
  assert.equal(await readFile(path.join(destination, "src", "app.js"), "utf8"), "current changes");
  await assert.rejects(backupSource(repository, destination, listFiles), { code: "EEXIST" });
});

test("gizli dosya veya proje disina cikan yol kaynak olarak kabul edilmez", async (t) => {
  const { repository, destination } = await fixture(t);
  for (const name of [".env", "src/.env.local", "src/credentials.json", "src/private.key", "../private", "C:\\private"]) {
    await assert.rejects(backupSource(repository, destination, async () => [name]), /guvensiz/);
  }
});

test("listelenen kaynak dosyasi eksikse yedek durdurulur", async (t) => {
  const { repository, destination } = await fixture(t);
  await assert.rejects(backupSource(repository, destination, async () => ["src/missing.js"]), /eksik/);
});
