import { useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { supabaseConfigError } from "../supabaseClient";

export default function Login() {
  const { authError, signIn } = useAuth();
  const [username, setUsername] = useState("moddisplay");
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError("");
    setSubmitting(true);

    try {
      await signIn(username, password);
      setPassword("");
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "Giriş başarısız. Yeniden deneyin."
      );
    } finally {
      setSubmitting(false);
    }
  }

  const visibleError = formError || authError || supabaseConfigError;

  return (
    <main className="login-page">
      <section className="login-card card shadow-sm">
        <div className="card-body p-4 p-md-5">
          <img alt="Mod Display" className="login-logo" src="/mod-display-logo.svg" />
          <p className="login-subtitle">Sipariş ve numune takip sistemi</p>
          <h1 className="h4 mb-2">Çalışan girişi</h1>
          <p className="text-secondary mb-4">
            Devam etmek için ortak kullanıcı bilgilerinizi girin.
          </p>

          {visibleError && (
            <div className="alert alert-danger" role="alert">
              {visibleError}
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="mb-3">
              <label className="form-label" htmlFor="login-username">
                Kullanıcı adı
              </label>
              <input
                autoComplete="username"
                className="form-control"
                id="login-username"
                maxLength={64}
                onChange={(event) => setUsername(event.target.value)}
                required
                value={username}
              />
            </div>

            <div className="mb-4">
              <label className="form-label" htmlFor="login-password">
                Şifre
              </label>
              <input
                autoComplete="current-password"
                className="form-control"
                id="login-password"
                maxLength={1024}
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </div>

            <button
              className="btn btn-primary w-100"
              disabled={submitting || Boolean(supabaseConfigError)}
              type="submit"
            >
              {submitting ? "Giriş yapılıyor..." : "Giriş yap"}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
