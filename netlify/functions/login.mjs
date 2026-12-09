import { Buffer } from "node:buffer";
import process from "node:process";

const USERNAME = "moddisplay";
const MAX_FAILED_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const failedAttemptsByIp = new Map();

const responseHeaders = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
  "Pragma": "no-cache",
  "X-Content-Type-Options": "nosniff",
};

function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...responseHeaders, ...extraHeaders },
  });
}

function isPublicKey(key) {
  if (key.startsWith("sb_publishable_")) {
    return key.length > "sb_publishable_".length;
  }

  if (key.startsWith("sb_secret_")) {
    return false;
  }

  const payload = key.split(".")[1];
  if (!payload) {
    return false;
  }

  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).role === "anon";
  } catch {
    return false;
  }
}

function getServerConfig() {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const publicKey = process.env.SUPABASE_ANON_KEY?.trim();
  const authEmail = process.env.MODDISPLAY_AUTH_EMAIL?.trim();

  if (!url || !publicKey || !authEmail || !isPublicKey(publicKey)) {
    return null;
  }

  try {
    const parsedUrl = new URL(url);
    if (!["https:", "http:"].includes(parsedUrl.protocol) || !parsedUrl.hostname) {
      return null;
    }
  } catch {
    return null;
  }

  return { url, publicKey, authEmail };
}

function cleanExpiredAttempts(now) {
  for (const [ip, attempt] of failedAttemptsByIp) {
    if (attempt.resetAt <= now) {
      failedAttemptsByIp.delete(ip);
    }
  }
}

function getRetryAfter(ip, now) {
  const attempt = failedAttemptsByIp.get(ip);
  if (!attempt || attempt.resetAt <= now || attempt.count < MAX_FAILED_ATTEMPTS) {
    return 0;
  }

  return Math.ceil((attempt.resetAt - now) / 1000);
}

function recordFailedAttempt(ip, now) {
  const previous = failedAttemptsByIp.get(ip);
  const attempt =
    previous && previous.resetAt > now
      ? previous
      : { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };

  attempt.count += 1;
  failedAttemptsByIp.set(ip, attempt);
}

export default async function loginHandler(request, context) {
  if (request.method !== "POST") {
    return jsonResponse(405, { message: "Yalnızca POST isteği kabul edilir." }, {
      Allow: "POST",
    });
  }

  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return jsonResponse(403, { message: "İstek kaynağı kabul edilmedi." });
  }

  const ip = typeof context?.ip === "string" && context.ip ? context.ip : "unknown";
  const now = Date.now();
  cleanExpiredAttempts(now);

  const retryAfter = getRetryAfter(ip, now);
  if (retryAfter > 0) {
    return jsonResponse(
      429,
      { message: "Çok fazla hatalı giriş denemesi. Bir süre sonra tekrar deneyin." },
      { "Retry-After": String(retryAfter) }
    );
  }

  const config = getServerConfig();
  if (!config) {
    return jsonResponse(503, { message: "Giriş servisi yapılandırılmamış." });
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    recordFailedAttempt(ip, now);
    return jsonResponse(400, { message: "Geçersiz giriş isteği." });
  }

  let credentials;
  try {
    const body = await request.text();
    if (body.length > 4096) {
      recordFailedAttempt(ip, now);
      return jsonResponse(400, { message: "Geçersiz giriş isteği." });
    }
    credentials = JSON.parse(body);
  } catch {
    recordFailedAttempt(ip, now);
    return jsonResponse(400, { message: "Geçersiz giriş isteği." });
  }

  const { username, password } = credentials ?? {};
  if (
    username !== USERNAME ||
    typeof password !== "string" ||
    password.length === 0 ||
    password.length > 1024
  ) {
    recordFailedAttempt(ip, now);
    return jsonResponse(401, { message: "Kullanıcı adı veya şifre hatalı." });
  }

  let authResponse;
  try {
    authResponse = await fetch(
      `${config.url}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        headers: {
          apikey: config.publicKey,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: config.authEmail,
          password,
        }),
      }
    );
  } catch {
    return jsonResponse(502, { message: "Giriş servisine ulaşılamadı." });
  }

  if (authResponse.status === 429) {
    recordFailedAttempt(ip, now);
    const upstreamRetryAfter = authResponse.headers.get("retry-after");
    const safeRetryAfter =
      upstreamRetryAfter && /^\d+$/.test(upstreamRetryAfter)
        ? upstreamRetryAfter
        : "60";
    return jsonResponse(
      429,
      { message: "Çok fazla hatalı giriş denemesi. Bir süre sonra tekrar deneyin." },
      { "Retry-After": safeRetryAfter }
    );
  }

  if (!authResponse.ok) {
    if ([400, 401, 403].includes(authResponse.status)) {
      recordFailedAttempt(ip, now);
      return jsonResponse(401, { message: "Kullanıcı adı veya şifre hatalı." });
    }

    return jsonResponse(502, { message: "Giriş servisi isteği tamamlayamadı." });
  }

  let authResult;
  try {
    authResult = await authResponse.json();
  } catch {
    return jsonResponse(502, { message: "Giriş servisi geçersiz yanıt verdi." });
  }

  if (
    !authResult ||
    typeof authResult !== "object" ||
    typeof authResult.access_token !== "string" ||
    typeof authResult.refresh_token !== "string"
  ) {
    return jsonResponse(502, { message: "Giriş servisi geçersiz yanıt verdi." });
  }

  failedAttemptsByIp.delete(ip);
  return jsonResponse(200, {
    access_token: authResult.access_token,
    refresh_token: authResult.refresh_token,
    expires_in: authResult.expires_in,
    token_type: authResult.token_type,
  });
}
