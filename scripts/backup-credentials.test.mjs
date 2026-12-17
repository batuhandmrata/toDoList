import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { test } from "node:test";
import { loadCredentials, saveCredentials } from "./backup-credentials.mjs";

test("kimlik bilgileri Windows kullanicisina bagli sifreyle saklanir ve ezilmez", { skip: process.platform !== "win32" }, async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "backup-dpapi-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "credentials.dat");
  const credentials = { password: "local-test-password", serviceKey: "local-test-key" };
  await saveCredentials(file, credentials);
  const encrypted = await readFile(file);
  assert.equal(encrypted.includes(Buffer.from(credentials.password)), false);
  assert.deepEqual(await loadCredentials(file), credentials);
  await assert.rejects(saveCredentials(file, credentials), { code: "EEXIST" });
  await saveCredentials(file, { ...credentials, password: "new-test-password" }, { replace: true });
  assert.equal((await loadCredentials(file)).password, "new-test-password");
});
