import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";

const COOKIE_NAME = "__Host-mod-backup-admin";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLIENT_OPTIONS = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

export class AdminError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function isSecretKey(key) {
  if (key.startsWith("sb_secret_")) return key.length > "sb_secret_".length;
  try {
    return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")).role === "service_role";
  } catch {
    return false;
  }
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function matchesPassword(provided, expected) {
  const first = createHash("sha256").update(provided).digest();
  const second = createHash("sha256").update(expected).digest();
  return timingSafeEqual(first, second);
}

export function makeToken() {
  return randomBytes(32).toString("base64url");
}

export function ipKey(ip, secret) {
  return createHmac("sha256", secret).update(ip).digest("hex");
}

export function cookieHeader(value, maxAge) {
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

export function getCookie(request) {
  const cookies = request.headers.get("cookie")?.split(";") || [];
  const values = cookies.map((part) => part.trim()).filter((part) => part.startsWith(`${COOKIE_NAME}=`));
  if (values.length !== 1) return null;
  const value = values[0].slice(COOKIE_NAME.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

export async function commonUser(request, { makeClient, env }) {
  const url = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const publicKey = env.SUPABASE_ANON_KEY?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const authEmail = env.MODDISPLAY_AUTH_EMAIL?.trim();
  if (!url || !publicKey || !serviceKey || !authEmail || !isSecretKey(serviceKey) || serviceKey === publicKey) {
    throw new AdminError(503, "Yönetici servisi yapılandırılmamış.");
  }
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw new AdminError(401, "Oturum doğrulanamadı. Yeniden giriş yapın.");
  let user;
  try {
    const auth = makeClient(url, publicKey, CLIENT_OPTIONS);
    const result = await auth.auth.getUser(token);
    if (result.error || result.data?.user?.email?.toLowerCase() !== authEmail.toLowerCase()) {
      throw new AdminError(401, "Oturum doğrulanamadı. Yeniden giriş yapın.");
    }
    user = result.data.user;
  } catch (error) {
    if (error instanceof AdminError) throw error;
    throw new AdminError(502, "Oturum doğrulama servisine ulaşılamadı.");
  }
  let authSessionId;
  try {
    authSessionId = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).session_id;
  } catch {
    throw new AdminError(401, "Oturum doğrulanamadı. Yeniden giriş yapın.");
  }
  if (!UUID.test(authSessionId || "") || !UUID.test(user?.id || "")) {
    throw new AdminError(401, "Oturum doğrulanamadı. Yeniden giriş yapın.");
  }
  return { client: makeClient(url, serviceKey, CLIENT_OPTIONS), serviceKey, authSessionId, userId: user.id };
}

export async function callAdminRpc(context, name, args) {
  const { data, error } = await context.client.rpc(name, args);
  if (error) throw new AdminError(503, "Yönetici servisi kullanılamıyor. Sunucu ayarlarını ve veritabanı kurulumunu kontrol edin.");
  return data;
}

export function sessionArgs(context, token) {
  return { p_token_hash: sha256(token), p_auth_session_id: context.authSessionId, p_user_id: context.userId };
}

export async function adminExpiry(request, context) {
  const token = getCookie(request);
  if (!token) return null;
  const expiry = await callAdminRpc(context, "backup_admin_session", sessionArgs(context, token));
  if (!expiry) return null;
  if (typeof expiry !== "string" || !Number.isFinite(Date.parse(expiry))) {
    throw new AdminError(503, "Yönetici oturumu doğrulanamadı.");
  }
  return Date.parse(expiry) > Date.now() ? expiry : null;
}
