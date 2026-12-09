import { useEffect, useRef, useState } from "react";
import {
  createProductionLog,
  loadProductionLogs,
  RECORD_TYPES,
  updateProductionLog,
} from "../data/records";
import { formatDate, formatTimestamp } from "../utils/dates";

export default function RecordDetails({ type, record, userId, onClose }) {
  const config = RECORD_TYPES[type];
  const [logs, setLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [logError, setLogError] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editingDescription, setEditingDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const requestLock = useRef(false);

  useEffect(() => {
    let active = true;
    setLoadingLogs(true);
    setLogError("");

    loadProductionLogs(type, record.id)
      .then((result) => {
        if (active) setLogs(result);
      })
      .catch((error) => {
        if (active) {
          setLogError(
            error instanceof Error ? error.message : "Üretim geçmişi yüklenemedi."
          );
        }
      })
      .finally(() => {
        if (active) setLoadingLogs(false);
      });

    return () => {
      active = false;
    };
  }, [type, record.id]);

  async function handleAddLog(event) {
    event.preventDefault();
    if (requestLock.current) return;

    requestLock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      const created = await createProductionLog(
        type,
        record.id,
        newDescription,
        userId
      );
      setLogs((current) => [created, ...current]);
      setNewDescription("");
      setNotice("Üretim geçmişine kayıt eklendi.");
    } catch (error) {
      setLogError(
        error instanceof Error ? error.message : "Üretim kaydı eklenemedi."
      );
    } finally {
      requestLock.current = false;
      setBusy(false);
    }
  }

  async function handleUpdateLog(event, logId) {
    event.preventDefault();
    if (requestLock.current) return;

    requestLock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      const updated = await updateProductionLog(logId, editingDescription);
      setLogs((current) =>
        current.map((log) => (log.id === updated.id ? updated : log))
      );
      setEditingId(null);
      setEditingDescription("");
      setNotice("Üretim geçmişi güncellendi.");
    } catch (error) {
      setLogError(
        error instanceof Error ? error.message : "Üretim geçmişi güncellenemedi."
      );
    } finally {
      requestLock.current = false;
      setBusy(false);
    }
  }

  function startEditing(log) {
    setEditingId(log.id);
    setEditingDescription(log.description);
    setLogError("");
    setNotice("");
  }

  return (
    <div
      className="record-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
      role="presentation"
    >
      <section
        aria-labelledby="record-details-title"
        aria-modal="true"
        className="record-modal record-details-modal"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="record-modal-header">
          <div>
            <p className="eyebrow">{config.label} detayları</p>
            <h2 className="h4 mb-0" id="record-details-title">
              {record[config.nameField]}
            </h2>
          </div>
          <button
            aria-label="Detayları kapat"
            className="btn-close"
            disabled={busy}
            onClick={onClose}
            type="button"
          />
        </div>

        <dl className="record-detail-grid">
          <div><dt>Müşteri</dt><dd>{record.customer || "—"}</dd></div>
          <div><dt>Adet</dt><dd>{record.quantity ?? "—"}</dd></div>
          <div><dt>Renk / RAL</dt><dd>{record.color_ral || "—"}</dd></div>
          {type === "orders" && (
            <div><dt>Sipariş tarihi</dt><dd>{formatDate(record.order_date)}</dd></div>
          )}
          <div><dt>Termin tarihi</dt><dd>{formatDate(record.due_date)}</dd></div>
          <div><dt>Üretim durumu</dt><dd>{record.status || "—"}</dd></div>
          <div>
            <dt>Kayıt işaretleri</dt>
            <dd>
              {record.is_completed ? "Tamamlandı" : "Tamamlanmadı"}
              {" · "}
              {record.is_archived ? "Arşivde" : "Aktif"}
            </dd>
          </div>
          <div className="record-detail-wide">
            <dt>Genel not</dt>
            <dd className="record-note">{record.notes || "Not eklenmemiş."}</dd>
          </div>
        </dl>

        <section className="production-history">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Üretim</p>
              <h3 className="h5 mb-0">Üretim geçmişi</h3>
            </div>
          </div>

          {logError && <div className="alert alert-danger" role="alert">{logError}</div>}
          {notice && <div className="alert alert-success" role="status">{notice}</div>}

          <form className="production-log-form" onSubmit={handleAddLog}>
            <label className="visually-hidden" htmlFor="new-production-log">
              Üretim geçmişi açıklaması
            </label>
            <textarea
              className="form-control"
              disabled={busy}
              id="new-production-log"
              maxLength={5000}
              onChange={(event) => setNewDescription(event.target.value)}
              placeholder="Üretim sürecindeki gelişmeyi yaz..."
              required
              rows="2"
              value={newDescription}
            />
            <button className="btn btn-primary" disabled={busy} type="submit">
              {busy ? "Kaydediliyor..." : "Geçmişe ekle"}
            </button>
          </form>

          {loadingLogs ? (
            <div className="inline-loading" role="status">Üretim geçmişi yükleniyor...</div>
          ) : logs.length === 0 ? (
            <p className="history-empty">Henüz üretim geçmişi kaydı yok.</p>
          ) : (
            <ol className="production-log-list">
              {logs.map((log) => (
                <li className="production-log-item" key={log.id}>
                  <div className="production-log-meta">
                    <time dateTime={log.created_at}>{formatTimestamp(log.created_at)}</time>
                    <button
                      className="btn btn-sm btn-link"
                      disabled={busy}
                      onClick={() => startEditing(log)}
                      type="button"
                    >
                      Düzenle
                    </button>
                  </div>
                  {editingId === log.id ? (
                    <form onSubmit={(event) => handleUpdateLog(event, log.id)}>
                      <textarea
                        className="form-control mb-2"
                        disabled={busy}
                        maxLength={5000}
                        onChange={(event) => setEditingDescription(event.target.value)}
                        required
                        rows="3"
                        value={editingDescription}
                      />
                      <div className="d-flex gap-2">
                        <button className="btn btn-sm btn-primary" disabled={busy} type="submit">
                          Kaydet
                        </button>
                        <button
                          className="btn btn-sm btn-outline-secondary"
                          disabled={busy}
                          onClick={() => setEditingId(null)}
                          type="button"
                        >
                          Vazgeç
                        </button>
                      </div>
                    </form>
                  ) : (
                    <p className="mb-0 production-log-description">{log.description}</p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      </section>
    </div>
  );
}
