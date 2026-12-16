import { useEffect, useRef, useState } from "react";
import {
  ATTACHMENT_CATEGORIES,
  deleteAttachment,
  getAttachmentUrl,
  loadAttachments,
  uploadAttachment,
} from "../data/records";
import { formatTimestamp } from "../utils/dates";
import useAutoRefresh from "../utils/useAutoRefresh";

function formatFileSize(size) {
  if (!size) return "0 KB";
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export default function AttachmentManager({ type, recordId }) {
  const [attachments, setAttachments] = useState([]);
  const [category, setCategory] = useState("Teknik Çizim");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [syncError, setSyncError] = useState("");
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState(null);
  const lock = useRef(false);

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setAttachments(await loadAttachments(type, recordId));
    } catch (err) {
      throw new Error(`Dosyalar listelenemedi: ${err instanceof Error ? err.message : "Bilinmeyen hata"}`);
    } finally {
      setLoading(false);
    }
  }

  useAutoRefresh(async (isActive) => {
    try {
      const items = await loadAttachments(type, recordId);
      if (!isActive()) return;
      setAttachments(items);
      setSyncError("");
    } catch (err) {
      if (!isActive()) return;
      console.error("Dosyalar otomatik güncellenemedi:", err);
      setSyncError("Dosyalar güncellenemedi. Otomatik olarak tekrar denenecek.");
    } finally {
      if (isActive()) setLoading(false);
    }
  }, !busy);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!error) return undefined;
    const timer = window.setTimeout(() => setError(""), 5000);
    return () => window.clearTimeout(timer);
  }, [error]);

  async function handleUpload(event) {
    const files = [...(event.target.files || [])];
    event.target.value = "";
    if (!files.length || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      for (const file of files) {
        await uploadAttachment(type, recordId, file, category);
      }
      await refresh();
      setNotice(`${files.length} dosya başarıyla yüklendi.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dosya yüklenemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function openAttachment(attachment) {
    setError("");
    try {
      const url = await getAttachmentUrl(attachment.storage_path);
      setPreview({ ...attachment, url });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dosya açılmadı.");
    }
  }

  async function downloadAttachment(attachment) {
    setError("");
    try {
      const url = await getAttachmentUrl(attachment.storage_path);
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Dosya indirilemedi (HTTP ${response.status}).`);
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = attachment.file_name;
      link.target = "_blank";
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dosya indirilemedi.");
    }
  }

  async function handleDelete(attachment) {
    if (!window.confirm(`"${attachment.file_name}" dosyasını silmek istiyor musunuz?`)) return;
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await deleteAttachment(attachment);
      setAttachments((current) => current.filter((item) => item.id !== attachment.id));
      setNotice("Dosya silindi.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dosya silinemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="attachment-manager">
      <div className="section-heading attachment-heading">
        <div>
          <p className="eyebrow">Teknik belgeler</p>
          <h3 className="h5 mb-0">Dosyalar ve Teknik Dokümanlar</h3>
        </div>
      </div>

      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {syncError && <div className="alert alert-warning" role="alert">{syncError}</div>}
      {notice && <div className="alert alert-success" role="status">{notice}</div>}

      <div className="attachment-toolbar">
        <label className="form-field">
          <span>Kategori</span>
          <select
            className="form-select"
            disabled={busy}
            onChange={(event) => setCategory(event.target.value)}
            value={category}
          >
            {ATTACHMENT_CATEGORIES.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="btn btn-primary attachment-upload-button mb-0">
          {busy ? "Dosyalar yükleniyor..." : "+ Dosya ekle"}
          <input
            accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
            disabled={busy}
            multiple
            onChange={handleUpload}
            type="file"
          />
        </label>
      </div>

      {loading ? (
        <div className="inline-loading" role="status">Dosyalar yükleniyor...</div>
      ) : attachments.length === 0 ? (
        <p className="history-empty">Henüz teknik doküman eklenmemiş.</p>
      ) : (
        <div className="attachment-list">
          {attachments.map((attachment) => (
            <article className="attachment-item" key={attachment.id}>
              <div className="attachment-file-icon" aria-hidden="true">
                {attachment.mime_type === "application/pdf" ? "PDF" : "IMG"}
              </div>
              <div className="attachment-file-info">
                <strong title={attachment.file_name}>{attachment.file_name}</strong>
                <span>{attachment.category || "Diğer"} · {formatFileSize(attachment.file_size)}</span>
                <small>{formatTimestamp(attachment.created_at)}</small>
              </div>
              <div className="attachment-actions">
                <button
                  className="btn btn-sm btn-outline-primary"
                  disabled={busy}
                  onClick={() => openAttachment(attachment)}
                  type="button"
                >
                  Görüntüle
                </button>
                <button
                  className="btn btn-sm btn-outline-secondary"
                  disabled={busy}
                  onClick={() => downloadAttachment(attachment)}
                  type="button"
                >
                  İndir
                </button>
                <button
                  className="btn btn-sm btn-outline-danger"
                  disabled={busy}
                  onClick={() => handleDelete(attachment)}
                  type="button"
                >
                  Sil
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {preview && (
        <div
          className="lightbox-backdrop attachment-preview-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreview(null);
          }}
          role="presentation"
        >
          <section className="attachment-preview-modal" role="dialog" aria-modal="true">
            <div className="record-modal-header">
              <div>
                <p className="eyebrow">{preview.category || "Dosya"}</p>
                <h2 className="h6 mb-0">{preview.file_name}</h2>
              </div>
              <button
                aria-label="Dosya önizlemeyi kapat"
                className="btn-close"
                onClick={() => setPreview(null)}
                type="button"
              />
            </div>
            {preview.mime_type === "application/pdf" ? (
              <iframe title={preview.file_name} src={preview.url} />
            ) : (
              <img alt={preview.file_name} src={preview.url} />
            )}
          </section>
        </div>
      )}
    </section>
  );
}
