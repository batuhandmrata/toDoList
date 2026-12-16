import { createClient } from "@supabase/supabase-js";
import process from "node:process";
import {
  AdminError, adminExpiry, callAdminRpc, commonUser, cookieHeader, getCookie,
  ipKey, makeToken, matchesPassword, sessionArgs,
} from "../lib/backup-admin.mjs";

function respond(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), { status, headers: {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  } });
}

export function createAdminHandler({ makeClient = createClient, env = process.env } = {}) {
  return async function adminHandler(request, netlifyContext) {
    if (request.method !== "POST") return respond(405, { message: "Yalnızca POST isteği kabul edilir." });
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return respond(403, { message: "İstek kaynağı kabul edilmedi." });
    if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
      return respond(400, { message: "Geçersiz yönetici isteği." });
    }
    try {
      const text = await request.text();
      if (text.length > 4096) return respond(400, { message: "Geçersiz yönetici isteği." });
      let body;
      try { body = JSON.parse(text); } catch { return respond(400, { message: "Geçersiz yönetici isteği." }); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return respond(400, { message: "Geçersiz yönetici isteği." });
      if (["status", "logout"].includes(body.action) && !getCookie(request)) {
        return respond(200, { active: false, expiresAt: null }, { "Set-Cookie": cookieHeader("", 0) });
      }
      const context = await commonUser(request, { makeClient, env });
      if (body.action === "status") {
        const expiresAt = await adminExpiry(request, context);
        return respond(200, { active: Boolean(expiresAt), expiresAt });
      }
      if (body.action === "logout") {
        const token = getCookie(request);
        if (token) await callAdminRpc(context, "backup_admin_end_session", sessionArgs(context, token));
        return respond(200, { active: false }, { "Set-Cookie": cookieHeader("", 0) });
      }
      if (body.action !== "login") return respond(400, { message: "Geçersiz yönetici işlemi." });
      const password = env.BACKUP_ADMIN_PASSWORD;
      if (typeof password !== "string" || password.length < 12 || password.length > 1024) {
        return respond(503, { message: "Yönetici şifresi yapılandırılmamış veya çok kısa." });
      }
      const ip = typeof netlifyContext?.ip === "string" && netlifyContext.ip ? netlifyContext.ip : "unknown";
      const retryAfter = await callAdminRpc(context, "backup_admin_attempt", { p_key: ipKey(ip, context.serviceKey) });
      if (!Number.isInteger(retryAfter) || retryAfter < 0) throw new AdminError(503, "Giriş deneme sınırı doğrulanamadı.");
      if (retryAfter > 0) return respond(429, { message: "Çok fazla giriş denemesi. Daha sonra tekrar deneyin." }, { "Retry-After": String(retryAfter) });
      if (typeof body.password !== "string" || body.password.length > 1024 || !matchesPassword(body.password, password)) {
        return respond(401, { message: "Yönetici şifresi hatalı." });
      }
      const previous = getCookie(request);
      if (previous) await callAdminRpc(context, "backup_admin_end_session", sessionArgs(context, previous));
      const token = makeToken();
      const expiresAt = await callAdminRpc(context, "backup_admin_create_session", sessionArgs(context, token));
      if (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) {
        throw new AdminError(503, "Yönetici oturumu oluşturulamadı.");
      }
      return respond(200, { active: true, expiresAt }, { "Set-Cookie": cookieHeader(token, 1800) });
    } catch (error) {
      if (error instanceof AdminError) return respond(error.status, { message: error.message });
      console.error("Yönetici servisi isteği tamamlayamadı.");
      return respond(502, { message: "Yönetici servisi isteği tamamlayamadı." });
    }
  };
}

export default createAdminHandler();
