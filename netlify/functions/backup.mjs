import { createClient } from "@supabase/supabase-js";
import { Buffer } from "node:buffer";
import process from "node:process";

const TABLES = new Set([
  "orders",
  "samples",
  "production_logs",
  "order_materials",
  "sample_materials",
  "record_attachments",
]);
const PAGE_SIZE = 100;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const headers = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

function respond(status, body) {
  return new Response(JSON.stringify(body), { status, headers });
}

function isSecretKey(key) {
  if (key.startsWith("sb_secret_")) return key.length > "sb_secret_".length;
  try {
    return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")).role === "service_role";
  } catch {
    return false;
  }
}

export function createBackupHandler({ makeClient = createClient, env = process.env } = {}) {
  return async function backupHandler(request) {
    if (request.method !== "POST") return respond(405, { message: "Yalnızca POST isteği kabul edilir." });
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return respond(403, { message: "İstek kaynağı kabul edilmedi." });
    if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
      return respond(400, { message: "Geçersiz yedek isteği." });
    }

    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return respond(401, { message: "Yedek için giriş yapmanız gerekiyor." });

    const url = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
    const publicKey = env.SUPABASE_ANON_KEY?.trim();
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    const authEmail = env.MODDISPLAY_AUTH_EMAIL?.trim();
    if (!url || !publicKey || !serviceKey || !authEmail || !isSecretKey(serviceKey) || serviceKey === publicKey) {
      return respond(503, { message: "Yedekleme servisi yapılandırılmamış. Yönetici sunucu ayarlarını tamamlamalı." });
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
    const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
    let authClient;
    try {
      authClient = makeClient(url, publicKey, options);
      const { data, error } = await authClient.auth.getUser(token);
      if (error || data?.user?.email?.toLowerCase() !== authEmail.toLowerCase()) {
        return respond(401, { message: "Oturum doğrulanamadı. Yeniden giriş yapın." });
      }
    } catch {
      return respond(502, { message: "Oturum doğrulama servisine ulaşılamadı." });
    }

    let client;
    try {
      client = makeClient(url, serviceKey, options);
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

      if (body.action === "file") {
        if (typeof body.id !== "string" || body.id.length < 1 || body.id.length > 128 ||
            typeof body.path !== "string" || !body.path || body.path.length > 2048) {
          return respond(400, { message: "Geçersiz dosya isteği." });
        }
        let table;
        let column;
        let bucket;
        if (body.kind === "photo" && ["orders", "samples"].includes(body.table) && [1, 2, 3].includes(body.slot)) {
          table = body.table;
          column = `photo_${body.slot}_path`;
          bucket = "mod-display-products";
        } else if (body.kind === "attachment") {
          table = "record_attachments";
          column = "storage_path";
          bucket = "mod-display-documents";
        } else {
          return respond(400, { message: "Geçersiz dosya türü." });
        }
        const { data, error } = await client.from(table).select(column).eq("id", body.id).maybeSingle();
        if (error) {
          console.error("Yedek dosya kaydı okunamadı:", table);
          return respond(502, { message: "Dosya kaydı okunamadı." });
        }
        if (!data || data[column] !== body.path) {
          return respond(409, { message: "Dosya kaydı değişti veya bulunamadı; yedeği tekrar başlatın." });
        }
        const signed = await client.storage.from(bucket).createSignedUrl(body.path, 300);
        if (signed.error || !signed.data?.signedUrl) {
          console.error("Yedek dosyası için adres alınamadı:", bucket);
          return respond(502, { message: "Dosya indirilemedi; yedek tamamlanmadı." });
        }
        return respond(200, { url: signed.data.signedUrl });
      }
      return respond(400, { message: "Geçersiz yedek işlemi." });
    } catch {
      console.error("Yedekleme servisi isteği tamamlayamadı.");
      return respond(502, { message: "Yedekleme servisi isteği tamamlayamadı." });
    }
  };
}

export default createBackupHandler();
