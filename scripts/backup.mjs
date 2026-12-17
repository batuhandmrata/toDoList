import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED_BUCKETS = ["mod-display-products", "mod-display-documents"];
const LOCAL_SUPABASE_CLI = path.join(REPOSITORY_ROOT, "node_modules", "supabase", "dist", "supabase.js");

export function commandInvocation(command, args) {
  if (command === "supabase" && existsSync(LOCAL_SUPABASE_CLI)) {
    return { executable: process.execPath, args: [LOCAL_SUPABASE_CLI, ...args] };
  }
  return { executable: process.platform === "win32" ? `${command}.exe` : command, args };
}

function runCommand(command, args, { capture = false } = {}) {
  const invocation = commandInvocation(command, args);
  return new Promise((resolve, reject) => {
    const child = spawn(invocation.executable, invocation.args, {
      shell: false,
      stdio: capture ? ["ignore", "pipe", "ignore"] : "inherit",
    });
    let output = "";
    let tooLarge = false;
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      output += chunk;
      if (output.length > 8 * 1024 * 1024) {
        tooLarge = true;
        child.kill();
      }
    });
    child.on("error", () => reject(new Error(`${command} baslatilamadi.`)));
    child.on("close", (code) => {
      if (code !== 0 || tooLarge) reject(new Error(`${command} basarisiz oldu.`));
      else resolve(output);
    });
  });
}

async function listBuckets(run, remote) {
  const listing = await run("rclone", ["lsf", `${remote}:`, "--dirs-only"], { capture: true });
  const buckets = listing.split(/\r?\n/).filter(Boolean).map((name) => name.replace(/\/$/, ""));
  for (const bucket of buckets) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(bucket) || bucket.endsWith(".") ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(bucket)) {
      throw new Error("Bir Storage bucket adi bilgisayara guvenli sekilde kaydedilemiyor.");
    }
  }
  for (const required of REQUIRED_BUCKETS) {
    if (!buckets.includes(required)) throw new Error(`Gerekli Storage bucket bulunamadi: ${required}`);
  }
  if (new Set(buckets.map((bucket) => bucket.toLowerCase())).size !== buckets.length) {
    throw new Error("Storage bucket adlari bilgisayarda birbirinden ayirt edilemiyor.");
  }
  return buckets.sort();
}

export async function fileManifest(root, current = root) {
  const files = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const file = path.join(current, entry.name);
    if (entry.isDirectory()) {
      files.push(...await fileManifest(root, file));
    } else if (entry.isFile()) {
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      files.push({ path: path.relative(root, file), size: (await stat(file)).size, sha256: hash.digest("hex") });
    } else {
      throw new Error("Yedekte normal dosya veya klasor olmayan bir oge bulundu.");
    }
  }
  return files;
}

export async function createBackup(options, run = runCommand) {
  const { backupRoot, projectRef, storageRemote, writesPaused } = options;
  if (!writesPaused) throw new Error("Siteye veri girisini durdurun ve --writes-paused ekleyin.");
  if (!/^[a-z0-9]{20}$/.test(projectRef || "")) throw new Error("Supabase proje referansi gecersiz.");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(storageRemote || "")) throw new Error("rclone kaynak adi gecersiz.");
  if (!backupRoot) throw new Error("Yedek klasoru belirtilmedi.");

  const root = await realpath(backupRoot);
  if (!(await stat(root)).isDirectory()) throw new Error("Yedek hedefi bir klasor olmali.");
  const repository = await realpath(REPOSITORY_ROOT);
  const relative = path.relative(repository, root);
  if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) {
    throw new Error("Yedek klasoru kaynak kod klasorunun disinda olmali.");
  }

  try {
    await run("docker", ["info", "--format", "{{.ServerVersion}}"], { capture: true });
  } catch {
    throw new Error("Docker Desktop calismiyor veya erisilemiyor.");
  }
  try {
    await run("supabase", ["--version"], { capture: true });
  } catch {
    throw new Error("Supabase CLI bulunamadi. README dosyasindaki kurulum adimlarini uygulayin.");
  }

  let config;
  try {
    config = await run("rclone", ["config", "show", storageRemote], { capture: true });
  } catch {
    throw new Error("rclone kaynagi okunamadi. Kurulumu ve kaynak adini kontrol edin.");
  }
  const endpoints = [...config.matchAll(/^\s*endpoint\s*=\s*(.+?)\s*$/gim)];
  config = "";
  let endpoint;
  try {
    if (endpoints.length !== 1) throw new Error();
    endpoint = new URL(endpoints[0][1].trim());
  } catch {
    throw new Error("rclone kaynaginda gecerli bir Supabase S3 endpoint belirtilmelidir.");
  }
  if (endpoint.protocol !== "https:" ||
      ![`${projectRef}.supabase.co`, `${projectRef}.storage.supabase.co`].includes(endpoint.hostname) ||
      endpoint.pathname.replace(/\/$/, "") !== "/storage/v1/s3" ||
      endpoint.username || endpoint.password || endpoint.port || endpoint.search || endpoint.hash) {
    throw new Error("rclone S3 endpoint adresi belirtilen Supabase projesiyle eslesmiyor.");
  }

  const buckets = await listBuckets(run, storageRemote);
  const started = new Date();
  const backupPath = await mkdtemp(path.join(root, `mod-display-${started.toISOString().replace(/[:.]/g, "-")}-`));
  const database = path.join(backupPath, "database");
  const storage = path.join(backupPath, "storage");
  try {
    await mkdir(database);
    await mkdir(storage);
    const dumps = [
      ["roles.sql", ["--role-only"]],
      ["schema.sql", []],
      ["data.sql", ["--use-copy", "--data-only", "-x", "storage.buckets_vectors", "-x", "storage.vector_indexes"]],
    ];
    for (const [name, flags] of dumps) {
      console.log(`Veritabani yedekleniyor: ${name}`);
      const output = path.join(database, name);
      await run("supabase", ["db", "dump", `--remote=${projectRef}`, "-f", output, ...flags]);
      if (!(await stat(output)).size) throw new Error(`Veritabani yedegi bos: ${name}`);
    }
    for (const bucket of buckets) {
      console.log(`Dosyalar kopyalaniyor ve karsilastiriliyor: ${bucket}`);
      const target = path.join(storage, bucket);
      await mkdir(target);
      await run("rclone", ["copy", `${storageRemote}:${bucket}`, target]);
      await run("rclone", ["check", `${storageRemote}:${bucket}`, target, "--download"]);
    }
    const finalBuckets = await listBuckets(run, storageRemote);
    if (JSON.stringify(buckets) !== JSON.stringify(finalBuckets)) {
      throw new Error("Yedekleme sirasinda Storage bucket listesi degisti.");
    }
    const manifest = {
      format: 1,
      project_ref: projectRef,
      started_utc: started.toISOString(),
      completed_utc: new Date().toISOString(),
      buckets,
      files: await fileManifest(backupPath),
    };
    await writeFile(path.join(backupPath, "BASARILI.json"), JSON.stringify(manifest, null, 2), { flag: "wx" });
    console.log(`Yedek tamamlandi: ${backupPath}`);
    return backupPath;
  } catch (error) {
    throw new Error(`Yedek tamamlanamadi. BASARILI.json bulunmayan klasor eksiktir: ${backupPath}. ${error.message}`);
  }
}

export async function verifyBackup(backupPath) {
  const root = await realpath(backupPath);
  const manifest = JSON.parse(await readFile(path.join(root, "BASARILI.json"), "utf8"));
  if (manifest.format !== 1 || !Array.isArray(manifest.files) || !Array.isArray(manifest.buckets)) {
    throw new Error("Yedek manifesti gecersiz.");
  }
  for (const bucket of manifest.buckets) {
    if (typeof bucket !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(bucket) || bucket.endsWith(".")) {
      throw new Error("Yedek manifestindeki bucket adi gecersiz.");
    }
    if (!(await stat(path.join(root, "storage", bucket))).isDirectory()) {
      throw new Error("Yedek Storage klasoru eksik.");
    }
  }
  const expected = new Map();
  for (const file of manifest.files) {
    if (typeof file.path !== "string" || typeof file.sha256 !== "string" ||
        typeof file.size !== "number" || expected.has(file.path)) {
      throw new Error("Yedek dosya listesi gecersiz.");
    }
    expected.set(file.path, file);
  }
  for (const name of ["roles.sql", "schema.sql", "data.sql"]) {
    if (!expected.has(path.join("database", name))) throw new Error(`Veritabani yedegi eksik: ${name}`);
  }
  const actual = (await fileManifest(root)).filter((file) => file.path !== "BASARILI.json");
  if (actual.length !== expected.size || actual.some((file) => {
    const saved = expected.get(file.path);
    return !saved || saved.size !== file.size || saved.sha256 !== file.sha256;
  })) {
    throw new Error("Yedekte eksik, eklenmis veya degismis dosya var.");
  }
  return manifest;
}

async function main() {
  const { values } = parseArgs({
    options: {
      "backup-root": { type: "string" },
      "project-ref": { type: "string" },
      "storage-remote": { type: "string" },
      "writes-paused": { type: "boolean", default: false },
      "verify": { type: "string" },
    },
  });
  if (values.verify) {
    if (values["backup-root"] || values["project-ref"] || values["storage-remote"] || values["writes-paused"]) {
      throw new Error("--verify diger seceneklerle birlikte kullanilamaz.");
    }
    await verifyBackup(values.verify);
    console.log("Yedek dosyalari dogrulandi. Bu kontrol geri yukleme testi yerine gecmez.");
    return;
  }
  await createBackup({
    backupRoot: values["backup-root"],
    projectRef: values["project-ref"],
    storageRemote: values["storage-remote"],
    writesPaused: values["writes-paused"],
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
