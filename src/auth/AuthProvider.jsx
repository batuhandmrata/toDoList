import { useEffect, useState } from "react";
import { AuthContext } from "./AuthContext";
import { supabase, supabaseConfigError } from "../supabaseClient";

export default function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    let active = true;

    if (!supabase) {
      Promise.resolve().then(() => {
        if (active) {
          setAuthError(supabaseConfigError || "Supabase yapılandırılamadı.");
          setLoading(false);
        }
      });

      return () => {
        active = false;
      };
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setSession(nextSession);
        setAuthError("");
        setLoading(false);
      }
    });

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) {
          return;
        }

        if (error) {
          setAuthError("Oturum bilgisi yüklenemedi. Yeniden giriş yapın.");
          setSession(null);
        } else {
          setAuthError("");
          setSession(data.session);
        }
        setLoading(false);
      })
      .catch(() => {
        if (active) {
          setAuthError("Oturum bilgisi yüklenemedi. Yeniden giriş yapın.");
          setSession(null);
          setLoading(false);
        }
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function signIn(username, password) {
    if (!supabase) {
      throw new Error(supabaseConfigError || "Supabase yapılandırılamadı.");
    }

    let response;
    try {
      response = await fetch("/.netlify/functions/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
    } catch {
      throw new Error("Giriş servisine ulaşılamadı.");
    }

    let result;
    try {
      result = await response.json();
    } catch {
      result = null;
    }

    if (!response.ok) {
      throw new Error(
        typeof result?.message === "string"
          ? result.message
          : "Giriş başarısız. Kullanıcı adı ve şifreyi kontrol edin."
      );
    }

    if (!result?.access_token || !result?.refresh_token) {
      throw new Error("Giriş servisi geçersiz oturum bilgisi döndürdü.");
    }

    const { error } = await supabase.auth.setSession({
      access_token: result.access_token,
      refresh_token: result.refresh_token,
    });

    if (error) {
      throw new Error("Oturum başlatılamadı. Yeniden deneyin.");
    }
  }

  async function signOut() {
    if (!supabase) {
      throw new Error(supabaseConfigError || "Supabase yapılandırılamadı.");
    }

    const { error } = await supabase.auth.signOut();
    if (error) {
      throw new Error("Çıkış yapılamadı. Yeniden deneyin.");
    }
  }

  return (
    <AuthContext.Provider
      value={{ session, loading, authError, signIn, signOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}
