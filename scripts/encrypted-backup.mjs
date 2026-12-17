import { spawn, execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, open, realpath, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const MAGIC = Buffer.from("MODBACKUP1\n", "ascii");
const HEADER_SIZE = MAGIC.length + 16 + 12;
const TAG_SIZE = 16;
const exec = promisify(execFile);

function keyFor(password, salt) {
  return scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
}

export async function makePrivateStage() {
  if (process.platform !== "win32") throw new Error("Gecici klasor icin Windows gerekli.");
  const tempRoot = await realpath(os.tmpdir());
  if (!process.env.LOCALAPPDATA) throw new Error("Yerel Windows uygulama klasoru bulunamadi.");
  const localRoot = await realpath(process.env.LOCALAPPDATA);
  const localRelative = path.relative(localRoot, tempRoot);
  if (localRelative === ".." || localRelative.startsWith(`..${path.sep}`) || path.isAbsolute(localRelative)) {
    throw new Error("Gecici klasor yerel Windows uygulama klasorunda olmali.");
  }
  for (const oneDrive of [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].filter(Boolean)) {
    const relative = path.relative(path.resolve(oneDrive), tempRoot);
    if (!relative || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
      throw new Error("Gecici klasor OneDrive disinda olmali.");
    }
  }
  const directory = await mkdtemp(path.join(tempRoot, "mod-display-private-"));
  try {
    const { stdout } = await exec("whoami.exe", ["/user", "/fo", "csv", "/nh"], { windowsHide: true });
    const sid = stdout.match(/S-1-(?:\d+-)+\d+/)?.[0];
    if (!sid) throw new Error("Windows kullanici kimligi okunamadi.");
    await exec("icacls.exe", [directory, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F"], { windowsHide: true });
    return directory;
  } catch {
    await rm(directory, { recursive: true, force: true });
    throw new Error("Gecici klasorun Windows izinleri korunamadi.");
  }
}

export function signManifest(manifest, password) {
  if (!/^[a-f0-9]{32}$/.test(manifest.auth_salt || "")) throw new Error("Yedek imzasi gecersiz.");
  const key = keyFor(password, Buffer.from(manifest.auth_salt, "hex"));
  const signature = createHmac("sha256", key).update(JSON.stringify(manifest)).digest("hex");
  key.fill(0);
  return signature;
}

export function verifyManifestSignature(manifest, password) {
  const { authentication, ...content } = manifest;
  if (typeof authentication !== "string" || !/^[a-f0-9]{64}$/.test(authentication)) {
    throw new Error("Yedek imzasi dogrulanamadi.");
  }
  const expected = Buffer.from(signManifest(content, password), "hex");
  if (!timingSafeEqual(expected, Buffer.from(authentication, "hex"))) {
    throw new Error("Yedek imzasi dogrulanamadi; parola yanlis veya rapor degismis.");
  }
}

export async function encryptDirectory(directory, destination, password) {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const header = Buffer.concat([MAGIC, salt, nonce]);
  const key = keyFor(password, salt);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  key.fill(0);
  cipher.setAAD(header);
  const hash = createHash("sha256");
  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  const output = await open(destination, "wx", 0o600);
  try {
    await output.writeFile(header);
  } finally {
    await output.close();
  }
  let child;
  try {
    child = spawn(process.platform === "win32" ? "tar.exe" : "tar", ["-c", "-f", "-", "-C", directory, "."], {
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    const exited = new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => code === 0 ? resolve() : reject(new Error("Arsiv olusturulamadi.")));
    });
    const stream = pipeline(child.stdout, counter, cipher, createWriteStream(destination, { flags: "r+", start: header.length }))
      .catch((error) => { child.kill(); throw error; });
    const outcomes = await Promise.allSettled([exited, stream]);
    if (outcomes.some((outcome) => outcome.status === "rejected")) throw new Error("Arsiv olusturulamadi.");
    const finished = await open(destination, "r+");
    try {
      const size = (await finished.stat()).size;
      const result = await finished.write(cipher.getAuthTag(), 0, TAG_SIZE, size);
      if (result.bytesWritten !== TAG_SIZE) throw new Error("Sifreleme etiketi eksik.");
      await finished.sync();
    } finally {
      await finished.close();
    }
    return hash.digest("hex");
  } catch {
    child?.kill();
    throw new Error("Sifreli yedek arsivi olusturulamadi.");
  }
}

export async function verifyEncryptedFile(file, password, expectedPlaintextHash) {
  const size = (await stat(file)).size;
  if (size <= HEADER_SIZE + TAG_SIZE) throw new Error("Sifreli yedek eksik.");
  const handle = await open(file, "r");
  const header = Buffer.alloc(HEADER_SIZE);
  const tag = Buffer.alloc(TAG_SIZE);
  try {
    const first = await handle.read(header, 0, header.length, 0);
    const last = await handle.read(tag, 0, tag.length, size - TAG_SIZE);
    if (first.bytesRead !== header.length || last.bytesRead !== tag.length || !header.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error("Sifreli yedek basligi gecersiz.");
    }
  } finally {
    await handle.close();
  }
  const salt = header.subarray(MAGIC.length, MAGIC.length + 16);
  const nonce = header.subarray(MAGIC.length + 16);
  const key = keyFor(password, salt);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  key.fill(0);
  decipher.setAAD(header);
  decipher.setAuthTag(tag);
  const plaintext = createHash("sha256");
  const ciphertext = createHash("sha256");
  ciphertext.update(header);
  const cipherCounter = new Transform({
    transform(chunk, _encoding, callback) {
      ciphertext.update(chunk);
      callback(null, chunk);
    },
  });
  const sink = new Writable({ write(chunk, _encoding, callback) { plaintext.update(chunk); callback(); } });
  try {
    await pipeline(createReadStream(file, { start: HEADER_SIZE, end: size - TAG_SIZE - 1 }), cipherCounter, decipher, sink);
  } catch {
    throw new Error("Sifreli yedek dogrulanamadi; parola yanlis veya dosya eksik ya da bozuk.");
  }
  ciphertext.update(tag);
  const plaintextHash = plaintext.digest("hex");
  if (expectedPlaintextHash && plaintextHash !== expectedPlaintextHash) {
    throw new Error("Sifreli yedek orijinal dosyalarla uyusmuyor.");
  }
  return { size, sha256: ciphertext.digest("hex") };
}
