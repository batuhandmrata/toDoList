import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { test } from "node:test";
import { commandInvocation, createBackup, verifyBackup } from "./backup.mjs";

const projectRef = "abcdefghijklmnopqrst";
const options = { projectRef, storageRemote: "backup", writesPaused: true };

test("projedeki Supabase CLI Node ile calistirilir", async () => {
  const invocation = commandInvocation("supabase", ["--version"]);
  assert.equal(invocation.executable, process.execPath);
  assert.match(invocation.args[0], /supabase[\\/]dist[\\/]supabase\.js$/);
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { stdout } = await promisify(execFile)(invocation.executable, invocation.args);
  assert.match(stdout, /^\d+\.\d+\.\d+/);
});

async function temporaryRoot(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "mod-backup-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function fakeCommands({ failCheck = false, wrongProject = false, missingBucket = false } = {}) {
  const calls = [];
  async function run(command, args) {
    calls.push([command, ...args]);
    if (command === "rclone" && args[0] === "config") {
      return `type = s3\nendpoint = https://${wrongProject ? "differentproject" : projectRef}.supabase.co/storage/v1/s3\n`;
    }
    if (command === "rclone" && args[0] === "lsf") {
      return missingBucket ? "mod-display-products/\n" : "mod-display-products/\nmod-display-documents/\nextra-bucket/\n";
    }
    if (command === "supabase" && args[0] === "db") {
      await writeFile(args[args.indexOf("-f") + 1], `dump ${args.join(" ")}`);
    }
    if (command === "rclone" && args[0] === "copy") {
      await writeFile(path.join(args[2], "object.bin"), `content ${args[1]}`);
    }
    if (command === "rclone" && args[0] === "check" && failCheck) {
      throw new Error("comparison failed");
    }
    return "";
  }
  return { calls, run };
}

test("veritabani ve tum bucketlar dogrulanip kontrol edilebilir manifest olusturulur", async (t) => {
  const backupRoot = await temporaryRoot(t);
  const fake = fakeCommands();
  const result = await createBackup({ ...options, backupRoot }, fake.run);
  const manifest = await verifyBackup(result);
  assert.deepEqual(manifest.buckets, ["extra-bucket", "mod-display-documents", "mod-display-products"]);
  assert.equal(manifest.files.length, 6);
  assert.equal(fake.calls.filter((call) => call[0] === "supabase" && call[1] === "db").length, 3);
  assert.equal(fake.calls.filter((call) => call[0] === "rclone" && call[1] === "check" && call.includes("--download")).length, 3);
  assert.equal(JSON.parse(await readFile(path.join(result, "BASARILI.json"), "utf8")).project_ref, projectRef);
  await writeFile(path.join(result, "database", "data.sql"), "changed");
  await assert.rejects(verifyBackup(result), /degismis/);
});

test("kopya dogrulanamazsa tamamlanmis yedek olarak isaretlenmez", async (t) => {
  const backupRoot = await temporaryRoot(t);
  await assert.rejects(createBackup({ ...options, backupRoot }, fakeCommands({ failCheck: true }).run), /tamamlanamadi/);
  const [folder] = await readdir(backupRoot);
  assert.equal((await readdir(path.join(backupRoot, folder))).includes("BASARILI.json"), false);
  await assert.rejects(verifyBackup(path.join(backupRoot, folder)));
});

test("yanlis proje, eksik bucket veya durdurulmamis veri girisinde yedek baslamaz", async (t) => {
  const backupRoot = await temporaryRoot(t);
  await assert.rejects(createBackup({ ...options, backupRoot }, fakeCommands({ wrongProject: true }).run), /eslesmiyor/);
  await assert.rejects(createBackup({ ...options, backupRoot }, fakeCommands({ missingBucket: true }).run), /bucket bulunamadi/);
  await assert.rejects(createBackup({ ...options, backupRoot, writesPaused: false }, fakeCommands().run), /durdurun/);
  assert.deepEqual(await readdir(backupRoot), []);
});
