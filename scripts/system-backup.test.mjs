import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createDecipheriv, createHash, scryptSync } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createSystemBackup, verifySystemBackup } from "./system-backup.mjs";

async function root(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "system-backup-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function adapters({ failStorage = false, corruptCount = false } = {}) {
  return {
    client: {},
    async source(_repository, directory) {
      await writeFile(path.join(directory, "package.json"), "{}");
      return ["package.json"];
    },
    async database({ directory }) {
      await writeFile(path.join(directory, "roles.sql"), "roles");
      await writeFile(path.join(directory, "database.sql"),
        'COPY "auth"."users" ("id") FROM stdin;\nsensitive-customer-entry-73\n\\.\nCOPY "auth"."identities" ("id") FROM stdin;\ni1\n\\.\n');
      return [{ table: '"auth"."users"', count: corruptCount ? 2 : 1 }, { table: '"auth"."identities"', count: 1 }];
    },
    async storage(_client, _url, directory) {
      if (failStorage) throw new Error("sensitive-token-must-not-be-logged");
      const buckets = [
        { info: { id: "mod-display-products" }, count: 1 },
        { info: { id: "mod-display-documents" }, count: 0 },
      ];
      for (const { info } of buckets) await mkdir(path.join(directory, info.id));
      const key = "test.png";
      const localName = `${createHash("sha256").update(key).digest("hex")}.bin`;
      const sha256 = createHash("sha256").update("abc").digest("hex");
      await writeFile(path.join(directory, buckets[0].info.id, localName), "abc");
      const files = [{ bucket: buckets[0].info.id, key, localName, sha256, size: 3 }];
      await writeFile(path.join(directory, "ENVANTER.json"), JSON.stringify({ buckets, files }));
      return { buckets, files };
    },
  };
}

function credentials(backupRoot) {
  return {
    backupRoot,
    projectRef: "abcdefghijklmnopqrst",
    dbHost: "aws-0-eu-west-1.pooler.supabase.com",
    dbPassword: "test-password",
    serviceKey: "sb_secret_test-only",
    backupPassword: "test-archive-password-123",
  };
}

test("sistem yedegi rapor ve sayimlarla tamamlanir, degisiklik sonradan saptanir", async (t) => {
  const directory = await root(t);
  const folder = await createSystemBackup(credentials(directory), adapters());
  const manifest = await verifySystemBackup(folder, credentials(directory).backupPassword);
  assert.equal(manifest.source_count, 1);
  assert.equal(manifest.tables[0].count, 1);
  assert.match(await readFile(path.join(folder, "YEDEK_RAPORU.txt"), "utf8"), /Geri yukleme test edilmemistir/);
  assert.deepEqual((await readdir(folder)).sort(), ["BASARILI.json", "YEDEK.mdbak", "YEDEK_RAPORU.txt"]);
  const encrypted = await readFile(path.join(folder, "YEDEK.mdbak"));
  assert.equal(encrypted.includes(Buffer.from("sensitive-customer-entry-73")), false);
  const header = encrypted.subarray(0, 39);
  const key = scryptSync(credentials(directory).backupPassword, header.subarray(11, 27), 32,
    { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
  const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(27));
  decipher.setAAD(header);
  decipher.setAuthTag(encrypted.subarray(-16));
  const tar = Buffer.concat([decipher.update(encrypted.subarray(39, -16)), decipher.final()]);
  const listing = execFileSync("tar", ["-tf", "-"], { input: tar, encoding: "utf8" });
  assert.match(listing, /database\/database\.sql/);
  assert.match(listing, /source\/package\.json/);
  await assert.rejects(verifySystemBackup(folder, "incorrect-password"), /dogrulanamadi/);
  const marker = await readFile(path.join(folder, "BASARILI.json"), "utf8");
  const edited = JSON.parse(marker);
  edited.tables[0].count = 9;
  await writeFile(path.join(folder, "BASARILI.json"), JSON.stringify(edited));
  await assert.rejects(verifySystemBackup(folder, credentials(directory).backupPassword), /imzasi dogrulanamadi/);
  await writeFile(path.join(folder, "BASARILI.json"), marker);
  const archive = await readFile(path.join(folder, "YEDEK.mdbak"));
  archive[archive.length - 1] ^= 1;
  await writeFile(path.join(folder, "YEDEK.mdbak"), archive);
  await assert.rejects(verifySystemBackup(folder, credentials(directory).backupPassword), /dogrulanamadi/);
});

test("hata veya uyusmayan kayit sayisi basari dosyasi olusturmaz ve gizli hatayi yazmaz", async (t) => {
  for (const scenario of [{ failStorage: true }, { corruptCount: true }]) {
    const directory = await root(t);
    await assert.rejects(createSystemBackup(credentials(directory), adapters(scenario)), /tamamlanamadi/);
    const [folder] = await readdir(directory);
    const files = await readdir(path.join(directory, folder));
    assert.equal(files.includes("BASARILI.json"), false);
    assert.doesNotMatch(await readFile(path.join(directory, folder, "HATA_RAPORU.txt"), "utf8"), /sensitive-token/);
  }
});

test("sifreli dosya eksikse dogrulama basarisiz olur", async (t) => {
  const directory = await root(t);
  const folder = await createSystemBackup(credentials(directory), adapters());
  await writeFile(path.join(folder, "YEDEK.mdbak"), "eksik");
  await assert.rejects(verifySystemBackup(folder, credentials(directory).backupPassword));
});
