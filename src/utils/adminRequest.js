import { supabase } from "../supabaseClient";

export async function serverRequest(endpoint, body, { signal } = {}) {
  if (!supabase) throw new Error("Supabase bağlantısı yapılandırılmamış.");
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new Error("Oturum doğrulanamadı. Yeniden giriş yapın.");
  let response;
  try {
    response = await fetch(`/.netlify/functions/${endpoint}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal,
    });
  } catch (requestError) {
    if (requestError?.name === "AbortError") throw requestError;
    throw new Error("Yönetici servisine ulaşılamadı.");
  }
  if (!response.ok) {
    let result;
    try { result = await response.json(); } catch { throw new Error("Servisten geçersiz yanıt alındı."); }
    const requestError = new Error(typeof result?.message === "string" ? result.message : "İşlem başarısız.");
    requestError.status = response.status;
    throw requestError;
  }
  return response;
}

export async function adminRequest(body) {
  const response = await serverRequest("admin", body);
  try { return await response.json(); } catch { throw new Error("Yönetici servisinden geçersiz yanıt alındı."); }
}
