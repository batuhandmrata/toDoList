import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabaseClient";
import { createRecordBackup } from "../utils/recordBackup";

async function backupRequest(body) {
  if (!supabase) throw new Error("Supabase bağlantısı yapılandırılmamış.");
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new Error("Oturum doğrulanamadı. Yeniden giriş yapın.");
  let response;
  try {
    response = await fetch("/.netlify/functions/backup", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new Error("Yedekleme servisine ulaşılamadı.");
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Yedekleme servisinden geçersiz yanıt alındı.");
  }
  if (!response.ok) throw new Error(typeof result?.message === "string" ? result.message : "Yedekleme isteği başarısız.");
  return result;
}

export default function BackupDialog({ onClose }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const lock = useRef(false);

  useEffect(() => {
    if (!busy) return undefined;
    function beforeUnload(event) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [busy]);

  async function handleBackup() {
    if (lock.current || !confirmed) return;
    if (!window.showDirectoryPicker) {
      setError("Klasör seçimi bu tarayıcıda desteklenmiyor. Bilgisayarda güncel Chrome veya Edge kullanın.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    setSuccess("");
    setProgress("");
    try {
      const directory = await window.showDirectoryPicker({ mode: "readwrite" });
      setProgress("Yedekleme servisi kontrol ediliyor...");
      await backupRequest({ action: "check" });
      const result = await createRecordBackup(directory, {
        listPage: (table, offset) => backupRequest({ action: "rows", table, offset }),
        getFileUrl: async (item) => {
          const result = await backupRequest({
            action: "file", kind: item.kind, table: item.table, id: item.id, slot: item.slot, path: item.path,
          });
          if (typeof result.url !== "string") throw new Error("Dosya indirme adresi alınamadı.");
          return result.url;
        },
        fetchFile: (url) => fetch(url, { cache: "no-store", referrerPolicy: "no-referrer" }),
        onProgress: setProgress,
      });
      setSuccess(`Yedek tamamlandı: ${result.name}. Klasördeki BASARILI.json dosyasını kontrol edin.`);
      setProgress("");
    } catch (backupError) {
      if (backupError?.name !== "AbortError") {
        setError(`${backupError instanceof Error ? backupError.message : "Yedek alınamadı."} BASARILI.json içermeyen klasörler eksik yedektir.`);
      }
      setProgress("");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <div
      className="record-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
      role="presentation"
    >
      <section aria-labelledby="backup-title" aria-modal="true" className="record-modal backup-modal" role="dialog">
        <div className="record-modal-header">
          <div>
            <p className="eyebrow">Veri güvenliği</p>
            <h2 className="h4 mb-0" id="backup-title">Sipariş ve numune yedeği</h2>
          </div>
          <button aria-label="Yedek penceresini kapat" className="btn-close" disabled={busy} onClick={onClose} type="button" />
        </div>
        <p>Siparişler, numuneler, üretim geçmişi, malzemeler ve kayıtlara bağlı fotoğraf ve belgeler seçtiğiniz klasöre kaydedilir.</p>
        <p>Bu işlem veritabanı şemasını ve site ayarlarını içermez; tam sistem yedeğinin yerine geçmez. Yedekleme bitene kadar bu sayfayı açık tutun.</p>
        <label className="backup-confirmation">
          <input checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)} type="checkbox" />
          <span>Tüm cihazlarda veri girişini ve dosya değişikliklerini durdurdum.</span>
        </label>
        {progress && <div className="inline-loading mt-3" role="status">{progress}</div>}
        {error && <div className="alert alert-danger mt-3" role="alert">{error}</div>}
        {success && <div className="alert alert-success mt-3" role="status">{success}</div>}
        <div className="backup-actions">
          <button className="btn btn-outline-secondary" disabled={busy} onClick={onClose} type="button">Kapat</button>
          <button className="btn btn-primary" disabled={busy || !confirmed} onClick={handleBackup} type="button">
            {busy ? "Yedek alınıyor..." : "Klasör seç ve yedekle"}
          </button>
        </div>
      </section>
    </div>
  );
}
