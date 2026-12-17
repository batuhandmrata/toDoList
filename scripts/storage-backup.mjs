import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { BACKUP_BUCKETS, isBackupObjectPath } from "../src/utils/backupScope.js";

function objectVersion(bucket, object) {
  const key = object?.key || object?.name;
  const size = object?.metadata?.size;
  const etag = object?.metadata?.eTag;
  if (!isBackupObjectPath(key) || typeof object.id !== "string" || !object.id ||
      typeof object.updated_at !== "string" || !Number.isFinite(Date.parse(object.updated_at)) ||
      !Number.isSafeInteger(size) || size < 0 || typeof etag !== "string" || !etag) {
    throw new Error(`${bucket}: dosya envanteri eksik veya desteklenmiyor.`);
  }
  return { bucket, key, id: object.id, updatedAt: object.updated_at, size, etag };
}

export async function storageInventory(client) {
  const buckets = [];
  const objects = [];
  for (const bucket of BACKUP_BUCKETS) {
    const info = await client.storage.getBucket(bucket);
    if (info.error || info.data?.id !== bucket) throw new Error(`${bucket}: dosya alani okunamadi.`);
    const paths = new Set();
    const cursors = new Set();
    let cursor = null;
    do {
      const options = { limit: 100, with_delimiter: false, sortBy: { column: "name", order: "asc" } };
      if (cursor) options.cursor = cursor;
      const result = await client.storage.from(bucket).listV2(options);
      const data = result.data;
      if (result.error || !data || !Array.isArray(data.objects) || !Array.isArray(data.folders) ||
          data.folders.length || typeof data.hasNext !== "boolean" ||
          (data.hasNext && (typeof data.nextCursor !== "string" || !data.nextCursor ||
            cursors.has(data.nextCursor) || data.objects.length === 0))) {
        throw new Error(`${bucket}: dosya envanteri okunamadi.`);
      }
      for (const object of data.objects) {
        const version = objectVersion(bucket, object);
        if (paths.has(version.key)) throw new Error(`${bucket}: dosya envanteri tekrar iceriyor.`);
        paths.add(version.key);
        objects.push(version);
      }
      cursor = data.hasNext ? data.nextCursor : null;
      if (cursor) cursors.add(cursor);
    } while (cursor);
    buckets.push({ info: info.data, count: paths.size });
  }
  objects.sort((a, b) => a.bucket.localeCompare(b.bucket) || a.key.localeCompare(b.key));
  return { buckets, objects };
}

async function downloadHash(client, baseUrl, object, destination, fetchFile) {
  const result = await client.storage.from(object.bucket).createSignedUrl(object.key, 60);
  if (result.error || typeof result.data?.signedUrl !== "string") {
    throw new Error(`${object.bucket}: dosya icin indirme yetkisi alinamadi.`);
  }
  let url;
  try {
    url = new URL(result.data.signedUrl);
  } catch {
    throw new Error(`${object.bucket}: indirme adresi gecersiz.`);
  }
  if (url.origin !== new URL(baseUrl).origin || url.username || url.password) {
    throw new Error(`${object.bucket}: indirme adresi proje ile eslesmiyor.`);
  }
  let response;
  try {
    response = await fetchFile(url, { redirect: "error", headers: { "Accept-Encoding": "identity" } });
  } catch {
    throw new Error(`${object.bucket}: dosya indirilemedi.`);
  }
  const etag = response.headers.get("etag")?.replace(/^"|"$/g, "");
  if (!response.ok || !response.body || etag !== object.etag.replace(/^"|"$/g, "")) {
    throw new Error(`${object.bucket}: dosya surumu veya indirme yaniti dogrulanamadi.`);
  }
  const hash = createHash("sha256");
  let size = 0;
  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > object.size) return callback(new Error("Indirilen dosyanin boyutu uyusmuyor."));
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  const writer = destination
    ? createWriteStream(destination, { flags: "wx" })
    : new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  await pipeline(Readable.fromWeb(response.body), counter, writer);
  if (size !== object.size) throw new Error(`${object.bucket}: dosya boyutu uyusmuyor.`);
  return hash.digest("hex");
}

export async function backupStorage(client, baseUrl, directory, fetchFile = fetch) {
  const before = await storageInventory(client);
  const files = [];
  for (const bucket of BACKUP_BUCKETS) await mkdir(path.join(directory, bucket), { recursive: true });
  for (const object of before.objects) {
    const name = `${createHash("sha256").update(object.key).digest("hex")}.bin`;
    const destination = path.join(directory, object.bucket, name);
    const sha256 = await downloadHash(client, baseUrl, object, destination, fetchFile);
    const secondHash = await downloadHash(client, baseUrl, object, null, fetchFile);
    if (sha256 !== secondHash) throw new Error(`${object.bucket}: kaynak dosya dogrulanamadi.`);
    files.push({ ...object, localName: name, sha256 });
  }
  const after = await storageInventory(client);
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    throw new Error("Yedekleme sirasinda Storage envanteri degisti.");
  }
  await writeFile(path.join(directory, "ENVANTER.json"), JSON.stringify({ buckets: before.buckets, files }, null, 2), { flag: "wx" });
  return { buckets: before.buckets, files };
}
