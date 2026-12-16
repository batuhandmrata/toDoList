import { useEffect, useRef, useState } from "react";
import { createRecordBackup } from "../utils/recordBackup";
import { serverRequest } from "../utils/adminRequest";

async function backupRequest(body, signal) {
  const response = await serverRequest("backup", body, { signal });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Yedekleme servisinden geçersiz yanıt alındı.");
  }
  return result;
}

export default function BackupDialog({ onClose, onExpired }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const lock = useRef(false);
  const abortRef = useRef(null);

  useEffect(() => () => abortRef.current?.abort(), []);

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
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError("");
    setSuccess("");
    setProgress("");
    try {
      const directory = await window.showDirectoryPicker({ mode: "readwrite" });
      setProgress("Yedekleme servisi kontrol ediliyor...");
      await backupRequest({ action: "check" }, controller.signal);
      const result = await createRecordBackup(directory, {
        listPage: (table, offset) => backupRequest({ action: "rows", table, offset }, controller.signal),
        getBucket: async (bucket) => (await backupRequest({ action: "bucket", bucket }, controller.signal)).bucket,
        listStoragePage: (bucket, cursor) => backupRequest({ action: "storage", bucket, cursor }, controller.signal),
        fetchFile: (item, offset, etag) => serverRequest("backup", {
          action: "file", kind: item.kind, bucket: item.bucket, path: item.path, offset, etag,
        }, { signal: controller.signal }),
        signal: controller.signal,
        onProgress: setProgress,
      });
      setSuccess(`Yedek tamamlandı: ${result.name}. Klasördeki BASARILI.json dosyasını kontrol edin.`);
      setProgress("");
    } catch (backupError) {
      if (backupError?.status === 403 || backupError?.status === 401) onExpired();
      if (backupError?.name !== "AbortError") {
        setError(`${backupError instanceof Error ? backupError.message : "Yedek alınamadı."} BASARILI.json içermeyen klasörler eksik yedektir.`);
      }
      setProgress("");
    } finally {
      abortRef.current = null;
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
        <p>Siparişler, numuneler, üretim geçmişi, malzemeler ve iki uygulama dosya alanındaki güncel fotoğraf ve belgeler seçtiğiniz klasöre kaydedilir.</p>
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
