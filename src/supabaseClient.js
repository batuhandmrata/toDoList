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
  : createClient(projectUrl, publicKey);

export async function checkSupabaseConnection() {
  if (supabaseConfigError) {
    return { ok: false, message: supabaseConfigError };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(`${projectUrl}/rest/v1/`, {
      headers: {
        apikey: publicKey,
        Authorization: `Bearer ${publicKey}`,
        Accept: "application/openapi+json",
      },
      signal: controller.signal,
    });

    if (response.ok) {
      return {
        ok: true,
        message: "Supabase bağlantısı başarılı. REST API yanıt verdi.",
      };
    }

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        message: `Supabase isteği reddetti (HTTP ${response.status}). URL ile Publishable key'in aynı projeye ait olduğunu kontrol edin.`,
      };
    }

    return {
      ok: false,
      message: `Supabase REST API yanıt vermedi (HTTP ${response.status}). Proje URL'sini ve Supabase servis durumunu kontrol edin.`,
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
