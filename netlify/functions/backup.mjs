import { createClient } from "@supabase/supabase-js";
import { Buffer } from "node:buffer";
import process from "node:process";
import { AdminError, adminExpiry, commonUser } from "../lib/backup-admin.mjs";
import { BACKUP_BUCKETS, BACKUP_TABLES, isBackupObjectPath } from "../../src/utils/backupScope.js";

const TABLES = new Set(BACKUP_TABLES);
const BUCKETS = new Set(BACKUP_BUCKETS);
const PAGE_SIZE = 100;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const FILE_CHUNK_BYTES = 4 * 1024 * 1024;
const headers = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

function respond(status, body) {
  return new Response(JSON.stringify(body), { status, headers });
}

export function createBackupHandler({ makeClient = createClient, env = process.env, fetchStorage = fetch } = {}) {
  return async function backupHandler(request) {
    if (request.method !== "POST") return respond(405, { message: "Yalnızca POST isteği kabul edilir." });
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return respond(403, { message: "İstek kaynağı kabul edilmedi." });
    if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
      return respond(400, { message: "Geçersiz yedek isteği." });
    }

    let body;
    try {
      const text = await request.text();
      if (text.length > 4096) return respond(400, { message: "Geçersiz yedek isteği." });
      body = JSON.parse(text);
    } catch {
      return respond(400, { message: "Geçersiz yedek isteği." });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond(400, { message: "Geçersiz yedek isteği." });
    }
    let client;
    try {
      const context = await commonUser(request, { makeClient, env });
      if (!await adminExpiry(request, context)) return respond(403, { message: "Yedek almak için yönetici girişi yapın." });
      client = context.client;
    } catch (error) {
      if (error instanceof AdminError) return respond(error.status, { message: error.message });
      console.error("Yedekleme yetkisi doğrulanamadı.");
      return respond(502, { message: "Yedekleme yetkisi doğrulanamadı." });
    }

    try {
      if (body.action === "check") {
        const { error } = await client.from("orders").select("id", { count: "exact", head: true });
        if (error) return respond(503, { message: "Yedekleme servisi veritabanına erişemiyor. Yönetici sunucu ayarlarını kontrol etmeli." });
        return respond(200, { ok: true });
      }

      if (body.action === "rows") {
        if (!TABLES.has(body.table) || !Number.isSafeInteger(body.offset) ||
            body.offset < 0 || body.offset > Number.MAX_SAFE_INTEGER - PAGE_SIZE) {
          return respond(400, { message: "Geçersiz tablo veya sayfa." });
        }
        const { data, error, count } = await client.from(body.table).select("*", { count: "exact" })
          .order("id", { ascending: true })
          .range(body.offset, body.offset + PAGE_SIZE - 1);
        if (error || !Array.isArray(data) || typeof count !== "number") {
          console.error("Yedek tablosu okunamadı:", body.table);
          return respond(502, { message: `${body.table} verileri okunamadı.` });
        }
        const rows = [];
        let bytes = 0;
        for (const row of data) {
          const rowBytes = Buffer.byteLength(JSON.stringify(row), "utf8") + 1;
          if (bytes + rowBytes > MAX_PAGE_BYTES) {
            if (!rows.length) return respond(413, { message: `${body.table} tablosunda tek bir kayıt çok büyük. Yönetici yedekleme aracını kullanın.` });
            break;
          }
          rows.push(row);
          bytes += rowBytes;
        }
        return respond(200, { rows, total: count });
      }

      if (body.action === "bucket") {
        if (!BUCKETS.has(body.bucket)) return respond(400, { message: "Geçersiz dosya alanı." });
        const { data, error } = await client.storage.getBucket(body.bucket);
        if (error || !data || data.id !== body.bucket) {
          return respond(502, { message: "Dosya alanı bilgileri okunamadı." });
        }
        return respond(200, { bucket: data });
      }

      if (body.action === "storage") {
        if (!BUCKETS.has(body.bucket) || (body.cursor !== null &&
            (typeof body.cursor !== "string" || !body.cursor || body.cursor.length > 2048))) {
          return respond(400, { message: "Geçersiz dosya alanı veya sayfa." });
        }
        const options = { limit: PAGE_SIZE, with_delimiter: false, sortBy: { column: "name", order: "asc" } };
        if (body.cursor) options.cursor = body.cursor;
        const { data, error } = await client.storage.from(body.bucket).listV2(options);
        if (error || !data || !Array.isArray(data.objects) || !Array.isArray(data.folders) ||
            data.folders.length || typeof data.hasNext !== "boolean" ||
            (data.hasNext && (typeof data.nextCursor !== "string" || !data.nextCursor || data.nextCursor.length > 2048))) {
          return respond(502, { message: "Dosya alanı listesi okunamadı." });
        }
        const result = { objects: data.objects, nextCursor: data.hasNext ? data.nextCursor : null };
        if (Buffer.byteLength(JSON.stringify(result), "utf8") > MAX_PAGE_BYTES) {
          return respond(413, { message: "Dosya alanı listesi çok büyük. Yönetici yedekleme aracını kullanın." });
        }
        return respond(200, result);
      }

      if (body.action === "file") {
        if (body.kind !== "storage" || !BUCKETS.has(body.bucket) ||
            !isBackupObjectPath(body.path) ||
            !Number.isSafeInteger(body.offset) || body.offset < 0 ||
            body.offset > Number.MAX_SAFE_INTEGER - FILE_CHUNK_BYTES ||
            (body.offset > 0 && (typeof body.etag !== "string" || !/^[\x21-\x7e]{1,256}$/.test(body.etag)))) {
          return respond(400, { message: "Geçersiz dosya isteği." });
        }
        const bucket = body.bucket;
        const signed = await client.storage.from(bucket).createSignedUrl(body.path, 30);
        if (signed.error || !signed.data?.signedUrl) {
          console.error("Yedek dosyası için adres alınamadı:", bucket);
          return respond(502, { message: "Dosya indirilemedi; yedek tamamlanmadı." });
        }
        const upstreamHeaders = { Range: `bytes=${body.offset}-${body.offset + FILE_CHUNK_BYTES - 1}`, "Accept-Encoding": "identity" };
        if (body.offset > 0) upstreamHeaders["If-Match"] = body.etag;
        const upstream = await fetchStorage(signed.data.signedUrl, { headers: upstreamHeaders });
        if (upstream.status === 416 && upstream.headers.get("content-range") === "bytes */0" && body.offset === 0) {
          return new Response(new Uint8Array(0), { headers: { ...headers, "X-Backup-Offset": "0", "X-Backup-Length": "0", "X-Backup-Total": "0" } });
        }
        const range = upstream.headers.get("content-range")?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
        const etag = upstream.headers.get("etag");
        const [start, end, total] = range ? range.slice(1).map(Number) : [];
        if (upstream.status !== 206 || !upstream.body || ![start, end, total].every(Number.isSafeInteger) ||
            start !== body.offset || end < start || end >= total || end - start + 1 > FILE_CHUNK_BYTES ||
            !etag || !/^[\x21-\x7e]{1,256}$/.test(etag) || (body.offset > 0 && etag !== body.etag)) {
          console.error("Yedek dosyası güvenli parça olarak okunamadı:", bucket);
          return respond(502, { message: "Dosya indirilemedi; yedek tamamlanmadı." });
        }
        return new Response(upstream.body, { headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/octet-stream",
          "X-Content-Type-Options": "nosniff",
          "X-Backup-Offset": String(start),
          "X-Backup-Length": String(end - start + 1),
          "X-Backup-Total": String(total),
          "X-Backup-Etag": etag,
        } });
      }
      return respond(400, { message: "Geçersiz yedek işlemi." });
    } catch {
      console.error("Yedekleme servisi isteği tamamlayamadı.");
      return respond(502, { message: "Yedekleme servisi isteği tamamlayamadı." });
    }
  };
}

export default createBackupHandler();
