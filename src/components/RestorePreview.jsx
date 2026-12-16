import { useState } from "react";
import { inspectRecordBackup } from "../utils/inspectRecordBackup";

export default function RestorePreview({ onClose }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);

  async function selectBackup() {
    if (!window.showDirectoryPicker) {
      setError("Klasör seçimi desteklenmiyor. Bilgisayarda güncel Chrome veya Edge kullanın.");
      return;
    }
    setBusy(true);
    setError("");
    setPreview(null);
    try {
      const directory = await window.showDirectoryPicker({ mode: "read" });
      setPreview(await inspectRecordBackup(directory, setProgress));
    } catch (inspectionError) {
      if (inspectionError?.name !== "AbortError") {
        setError(inspectionError instanceof Error ? inspectionError.message : "Yedek incelenemedi.");
      }
    } finally {
      setProgress("");
      setBusy(false);
    }
  }

  return (
    <div className="record-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) onClose();
    }}>
      <section aria-labelledby="restore-title" aria-modal="true" className="record-modal backup-modal" role="dialog">
        <div className="record-modal-header">
          <h2 className="h4 mb-0" id="restore-title">Yedeği incele</h2>
          <button aria-label="Kapat" className="btn-close" disabled={busy} onClick={onClose} type="button" />
        </div>
        <div className="alert alert-warning">
          Güvenli geri alma henüz sağlanamadığı için geri yükleme devre dışıdır. Hiçbir mevcut veri veya dosya değiştirilmez.
          Bu ekran yalnızca yedek incelemesi yapar; geri yükleme testi veya yedeğin kaynağının doğrulanması değildir.
        </div>
        {progress && <p role="status">{progress}</p>}
        {error && <div className="alert alert-danger" role="alert">{error}</div>}
        {preview && (
          <>
            <dl>
              <dt>Yedek tarihi</dt><dd>{new Date(preview.completed).toLocaleString("tr-TR")}</dd>
              <dt>Sipariş</dt><dd>{preview.orders}</dd>
              <dt>Numune</dt><dd>{preview.samples}</dd>
              <dt>Dosya</dt><dd>{preview.files}</dd>
            </dl>
            <p>{preview.hasHashes ? "Dosya bütünlük özetleri eşleşiyor." : "Eski yedekte bütünlük özeti yok; dosya içeriğinin bozulmadığı doğrulanamaz."}</p>
            {!preview.hasStorageInventory && <p>Bu eski yedekte tüm uygulama dosya alanlarının envanteri yok; bağlı olmayan dosyalar eksik olabilir.</p>}
          </>
        )}
        <div className="backup-actions">
          <button className="btn btn-outline-secondary" disabled={busy} onClick={onClose} type="button">Kapat</button>
          <button className="btn btn-primary" disabled={busy} onClick={selectBackup} type="button">Yedek klasörünü seç</button>
        </div>
      </section>
    </div>
  );
}
