import { createClient } from "@supabase/supabase-js";
import { supabaseConfig } from "./supabaseConfig";

const projectUrl = supabaseConfig.url?.trim().replace(/\/+$/, "");
const publicKey = supabaseConfig.anonKey?.trim();

function getConfigError() {
  if (!projectUrl) {
    return "SUPABASE_URL yapılandırılmamış. Yerel ortamda .env.local, Netlify'da build değişkenlerini kontrol edin.";
  }

  if (!publicKey) {
    return "SUPABASE_ANON_KEY yapılandırılmamış. Supabase Publishable key değerini ekleyin.";
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(projectUrl);
  } catch {
    return "SUPABASE_URL geçerli bir URL değil.";
  }

  if (!["https:", "http:"].includes(parsedUrl.protocol) || !parsedUrl.hostname) {
    return "SUPABASE_URL http:// veya https:// ile başlayan geçerli bir URL olmalı.";
  }

  if (publicKey.startsWith("sb_secret_")) {
    return "Secret key kullanılamaz. Tarayıcı uygulamasına yalnızca Supabase Publishable key ekleyin.";
  }

  const jwtPayload = publicKey.split(".")[1];
  if (jwtPayload) {
    try {
      const payload = JSON.parse(
        atob(jwtPayload.replace(/-/g, "+").replace(/_/g, "/"))
      );
      if (payload.role === "service_role") {
        return "Service-role key kullanılamaz. Tarayıcı uygulamasına yalnızca Supabase Publishable key ekleyin.";
      }
    } catch {
      return "SUPABASE_ANON_KEY geçerli bir public key değil.";
    }
  }

  return null;
}

export const supabaseConfigError = getConfigError();

export const supabase = supabaseConfigError
  ? null
  : createClient(projectUrl, publicKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });

function getSafeErrorMessage(responseText) {
  let message = responseText;

  try {
    const body = JSON.parse(responseText);
    const serverMessage = [
      body.message,
      body.error_description,
      body.error,
    ].find((value) => typeof value === "string" && value.trim());

    if (serverMessage) {
      message = serverMessage;
    }
  } catch {
    message = responseText.replace(/<[^>]*>/g, " ");
  }

  return message
    .replaceAll(publicKey, "[gizli değer]")
    .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+/gi, "[gizli anahtar]")
    .replace(/\beyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){1,2}\b/g, "[gizli token]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [gizli]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[gizli token]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

export async function checkSupabaseConnection() {
  if (supabaseConfigError) {
    return { ok: false, message: supabaseConfigError };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(`${projectUrl}/auth/v1/health`, {
      headers: {
        apikey: publicKey,
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    if (response.ok) {
      return {
        ok: true,
        message: "Supabase bağlantısı başarılı. Auth health endpoint yanıt verdi.",
      };
    }

    const responseText = await response.text();
    const safeErrorMessage = getSafeErrorMessage(responseText);
    const errorDetails = safeErrorMessage
      ? ` Sunucu mesajı: ${safeErrorMessage}`
      : "";

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        message: `Supabase isteği reddetti (HTTP ${response.status}). URL ile Publishable key'in aynı projeye ait olduğunu kontrol edin.${errorDetails}`,
      };
    }

    return {
      ok: false,
      message: `Supabase health endpoint yanıt vermedi (HTTP ${response.status}). Proje URL'sini ve Supabase servis durumunu kontrol edin.${errorDetails}`,
    };
  } catch (error) {
    const message =
      error.name === "AbortError"
        ? "Supabase bağlantı kontrolü zaman aşımına uğradı."
        : "Supabase'e ulaşılamadı. URL'yi, internet bağlantısını ve tarayıcı CORS ayarlarını kontrol edin.";
    return { ok: false, message };
  } finally {
    clearTimeout(timeoutId);
  }
}
