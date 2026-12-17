import { useState } from "react";
import { loadLiveActivity } from "../data/records";
import { formatTimestamp } from "../utils/dates";
import useAutoRefresh from "../utils/useAutoRefresh";

const FIELD_LABELS = {
  status: "Durum",
  active_stages: "Üretim aşamaları",
  produced_qty: "Üretilen miktar",
  painted_qty: "Boyanan miktar",
  ready_to_ship_qty: "Sevke hazır miktar",
  is_completed: "Tamamlanma",
  is_archived: "Arşiv",
  shipped_qty: "Sevk miktarı",
  shipped_at: "Sevk tarihi",
  description: "Sevk notu",
};

function valueText(value) {
  if (typeof value === "boolean") return value ? "Evet" : "Hayır";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "Yok";
  if (value === null || value === undefined || value === "") return "—";
  return typeof value === "number" ? value.toLocaleString("tr-TR") : String(value);
}

function activityTitle(activity) {
  if (activity.kind === "created") return `Yeni ${activity.record_type === "orders" ? "sipariş" : "numune"} oluşturuldu`;
  if (activity.kind === "shipment") return "Sevkiyat kaydı oluşturuldu";
  if (activity.kind === "shipment_edit") return "Sevkiyat bilgisi güncellendi";
  if (activity.kind === "note" || !activity.kind) return "Üretim notu eklendi";
  if (activity.kind === "status" || activity.kind === "status_note") return "Üretim durumu değiştirildi";
  if (activity.kind !== "change") return "Üretim geçmişi kaydı";
  const changes = activity.changes || {};
  if (changes.is_archived?.new === true) return "Kayıt arşivlendi";
  if (changes.status?.new === "Sevk Edildi") return "Kayıt sevk edildi";
  if (changes.is_completed?.new === true) return "Kayıt tamamlandı";
  if (changes.status || changes.active_stages) return "Üretim durumu değiştirildi";
  if (changes.is_archived || changes.is_completed) return "Kayıt durumu değiştirildi";
  return "Üretim bilgisi güncellendi";
}

function activityChanges(changes) {
  return Object.entries(changes || {}).filter(([field]) => FIELD_LABELS[field]).map(([field, change]) => ({
    field,
    text: `${FIELD_LABELS[field]}: ${valueText(change.old)} → ${valueText(change.new)}`,
  }));
}

export default function LiveActivity() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useAutoRefresh(async (isActive) => {
    try {
      const next = await loadLiveActivity();
      if (isActive()) {
        setItems(next);
        setError("");
      }
    } catch (reason) {
      if (isActive()) setError(reason instanceof Error ? reason.message : "Canlı akış yüklenemedi.");
    } finally {
      if (isActive()) setLoading(false);
    }
  });

  return (
    <section aria-labelledby="activity-title" className="records-section live-activity">
      <div className="records-section-heading"><h2 id="activity-title">Canlı Akış</h2></div>
      {loading ? (
        <div className="loading-state" role="status">
          <span aria-hidden="true" className="spinner-border spinner-border-sm" /> Hareketler yükleniyor...
        </div>
      ) : error ? (
        <div className="alert alert-danger" role="alert">{error} Otomatik olarak tekrar denenecek.</div>
      ) : items.length === 0 ? (
        <p className="history-empty">Henüz hareket bulunmuyor</p>
      ) : (
        <div className="production-history-inline">
          <ol className="production-log-list">
            {items.map((item) => (
              <li className="production-log-item live-activity-item" key={item.event_key}>
                <div className="production-log-meta">
                  <span className="live-activity-type">{item.record_type === "orders" ? "Sipariş" : "Numune"}</span>
                  <time dateTime={item.occurred_at}>{formatTimestamp(item.occurred_at)}</time>
                </div>
                <strong className="live-activity-title">{activityTitle(item)}</strong>
                <div className="production-log-description">
                  <div>Müşteri: {item.customer || "—"}</div>
                  <div>Ürün: {item.record_name || "—"}</div>
                  {item.quantity != null && <div>{item.kind === "shipment" ? "Sevk edilen miktar" : "Güncel miktar"}: {valueText(item.quantity)} adet</div>}
                  {item.description && <div>{item.description}</div>}
                  {activityChanges(item.changes).map((change) => <div key={change.field}>{change.text}</div>)}
                  {item.actor_id && <div className="live-activity-actor">Kullanıcı: {item.actor_id}</div>}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
