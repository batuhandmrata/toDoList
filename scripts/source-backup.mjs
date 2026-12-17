import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { Buffer } from "node:buffer";
import { constants, createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, realpath } from "node:fs/promises";
import path from "node:path";

function runGit(repository) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["--no-optional-locks", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: repository,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const chunks = [];
    let length = 0;
    child.stdout.on("data", (chunk) => {
      length += chunk.length;
      if (length > 16 * 1024 * 1024) child.kill();
      else chunks.push(chunk);
    });
    child.on("error", () => reject(new Error("Kaynak dosyalari listelenemedi; Git kurulumunu kontrol edin.")));
    child.on("close", (code) => {
      if (code !== 0 || length > 16 * 1024 * 1024) reject(new Error("Kaynak dosyalari listelenemedi."));
      else resolve(Buffer.concat(chunks).toString("utf8").split("\0").filter(Boolean));
    });
  });
}

function safeSourcePath(name) {
  if (!name || name.includes("\\") || path.posix.isAbsolute(name)) return false;
  const parts = name.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." ||
      part.toLowerCase() === ".git" || /^\.env(?:\.|$)/i.test(part) && part !== ".env.example" ||
      /\.(?:pem|p12|pfx|key)$/i.test(part) || /^(?:credentials|service-account|secrets)\.json$/i.test(part))) return false;
  return true;
}

async function hashFile(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export async function backupSource(repository, destination, listFiles = runGit) {
  const root = await realpath(repository);
  const names = [...new Set(await listFiles(root))].sort();
  const copied = [];
  for (const name of names) {
    if (!safeSourcePath(name)) throw new Error("Kaynak listesinde guvensiz veya gizli dosya adi var.");
    const source = path.join(root, ...name.split("/"));
    let info;
    try {
      info = await lstat(source);
    } catch (error) {
      if (error.code === "ENOENT") throw new Error("Kaynak dosyasi eksik veya esitleme nedeniyle erisilemiyor.");
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("Kaynak dosyasi normal dosya degil.");
    const actual = await realpath(source);
    const relative = path.relative(root, actual);
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error("Kaynak dosyasi proje klasorunun disinda.");
    }
    const target = path.join(destination, ...name.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    const before = await hashFile(source);
    await copyFile(source, target, constants.COPYFILE_EXCL);
    if (before !== await hashFile(target) || before !== await hashFile(source)) {
      throw new Error("Yedekleme sirasinda bir kaynak dosyasi degisti.");
    }
    copied.push(name);
  }
  if (!copied.length) throw new Error("Yedeklenecek kaynak kodu bulunamadi.");
  return copied;
}
