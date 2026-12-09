import { useState } from "react";
import {
  checkSupabaseConnection,
  supabaseConfigError,
} from "../supabaseClient";

export default function SupabaseConnectionCheck() {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState(
    supabaseConfigError
      ? { ok: false, message: supabaseConfigError }
      : { ok: null, message: "Bağlantı henüz kontrol edilmedi." }
  );

  async function handleCheckConnection() {
    setChecking(true);
    setResult({ ok: null, message: "Supabase bağlantısı kontrol ediliyor..." });

    try {
      setResult(await checkSupabaseConnection());
    } finally {
      setChecking(false);
    }
  }

  const alertType =
    result.ok === null ? "info" : result.ok ? "success" : "danger";

  return (
    <section className="card mb-3" aria-labelledby="supabase-status-title">
      <div className="card-body d-flex align-items-center justify-content-between gap-3 flex-wrap">
        <div className="flex-grow-1">
          <h2 className="h6 mb-2" id="supabase-status-title">
            Supabase bağlantı durumu
          </h2>
          <div
            className={`alert alert-${alertType} mb-0 py-2`}
            role={result.ok === false ? "alert" : "status"}
            aria-live="polite"
          >
            {result.message}
          </div>
        </div>
        <button
          className="btn btn-outline-primary"
          type="button"
          onClick={handleCheckConnection}
          disabled={checking || Boolean(supabaseConfigError)}
        >
          {checking ? "Kontrol ediliyor..." : "Bağlantıyı test et"}
        </button>
      </div>
    </section>
  );
}
