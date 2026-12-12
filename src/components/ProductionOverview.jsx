import { RECORD_TYPES } from "../data/records";
import { formatDate, getTodayInIstanbul } from "../utils/dates";
import {
  computeDeliveryRisks,
  computeProductionMetrics,
  computeStageBottlenecks,
  getStatusTone,
} from "../utils/production";

function formatWaitingLabel(days) {
  if (days <= 0) return "Bugün girdi";
  return `${days} gün bekliyor`;
}

export function ProductionKpiGrid({
  scopeType,
  onScopeChange,
  records,
  activeFilter = "",
  onFilterSelect,
}) {
  const today = getTodayInIstanbul();
  const isOrders = scopeType === "orders";
  const metrics = computeProductionMetrics(records, today);

  const kpiCards = [
    ["", isOrders ? "Toplam aktif sipariş" : "Toplam aktif numune", metrics.total, "neutral"],
    ["Üretimde", "Üretimde", metrics.inProduction, "blue"],
    ["Boyada", "Boyada", metrics.inPaint, "purple"],
    ["Paketlemede", "Paketlemede", metrics.inPackaging, "amber"],
    ["Üretim Tamamlandı", "Üretim Tamamlandı", metrics.completed, "green"],
    ["Sevke Hazır", "Sevke Hazır", metrics.readyToShip, "teal"],
    ["Sevk Edildi", "Sevk Edildi", metrics.shipped, "emerald"],
    ["__overdue", isOrders ? "Geciken siparişler" : "Geciken numuneler", metrics.overdue, "danger"],
  ];

  return (
    <section aria-label="Üretim yönetim KPI özeti" className="production-kpi-section">
      <div className="production-kpi-header">
        <div>
          <p className="eyebrow">Üretim yönetim paneli</p>
          <h3 className="h6 mb-0">
            {isOrders ? "Aktif Sipariş Metrikleri" : "Aktif Numune Metrikleri"}
          </h3>
        </div>
        {onScopeChange && (
          <div className="production-scope-toggle" role="group" aria-label="Kayıt türü filtresi">
            <button
              aria-pressed={scopeType === "orders"}
              className={`btn btn-sm ${scopeType === "orders" ? "btn-primary" : "btn-outline-secondary"}`}
              onClick={() => onScopeChange("orders")}
              type="button"
            >
              Siparişler
            </button>
            <button
              aria-pressed={scopeType === "samples"}
              className={`btn btn-sm ${scopeType === "samples" ? "btn-primary" : "btn-outline-secondary"}`}
              onClick={() => onScopeChange("samples")}
              type="button"
            >
              Numuneler
            </button>
          </div>
        )}
      </div>

      <div className="production-kpi-grid" aria-label="Üretim KPI'ları">
        {kpiCards.map(([filterStatus, label, value, tone]) => {
          const isActive = activeFilter === filterStatus && filterStatus !== "";
          return (
            <button
              className={`production-kpi-card production-kpi-${tone}${isActive ? " is-active" : ""}`}
              key={label}
              onClick={() => onFilterSelect?.(scopeType, filterStatus)}
              type="button"
            >
              <strong>{value}</strong>
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function ProductionInsights({
  scopeType,
  records,
  logsByRecordId = {},
  onFilterSelect,
  onOpenRecord,
}) {
  const today = getTodayInIstanbul();
  const nameField = RECORD_TYPES[scopeType].nameField;
  const recordLabel = scopeType === "orders" ? "sipariş" : "numune";
  const { activeCount, stageSummaries, waitingRecords } = computeStageBottlenecks(
    records,
    logsByRecordId,
    today
  );
  const dueRiskItems = computeDeliveryRisks(records, today).slice(0, 8);

  return (
    <div className="production-insights-grid">
      <section className="production-insight-card">
        <div className="production-insight-header">
          <h3>Aşamalarda Bekleyen İşler</h3>
          <span className="production-insight-meta">
            {activeCount} aktif {recordLabel}
          </span>
        </div>
        <div className="production-stage-list">
          {stageSummaries.map(({ stage, count, maxDays }) => (
            <button
              className="production-stage-row"
              key={stage}
              onClick={() => onFilterSelect?.(scopeType, stage)}
              type="button"
            >
              <span className="production-stage-name">
                <span className={`stage-pill stage-pill-${getStatusTone(stage)}`}>
                  {stage}
                </span>
              </span>
              <span className="production-stage-stats">
                {count > 0 && stage !== "Sevk Edildi" && (
                  <small>En uzun: {maxDays === 0 ? "Bugün" : `${maxDays} gün`}</small>
                )}
                <strong>{count}</strong>
              </span>
            </button>
          ))}
        </div>

        <div className="production-bottleneck-sub">
          <h4>En Uzun Süredir Bekleyenler</h4>
          {waitingRecords.length === 0 ? (
            <p className="history-empty mb-0">Aşamada bekleyen aktif iş yok.</p>
          ) : (
            waitingRecords.slice(0, 5).map(({ item, days }) => (
              <button
                className="production-wait-row"
                key={item.id}
                onClick={() => onOpenRecord?.(scopeType, item)}
                type="button"
              >
                <span className="production-row-main">
                  <strong>{item.customer} · {item[nameField]}</strong>
                  <small className={`stage-pill stage-pill-${getStatusTone(item.status || "Bekliyor")}`}>
                    {item.status || "Bekliyor"}
                  </small>
                </span>
                <span className={`production-wait-days${days >= 5 ? " is-high" : ""}`}>
                  {formatWaitingLabel(days)}
                </span>
              </button>
            ))
          )}
        </div>
      </section>

      <section className="production-insight-card">
        <div className="production-insight-header">
          <h3>Teslimat Riski</h3>
          <span className="production-insight-meta">Europe/Istanbul</span>
        </div>
        {dueRiskItems.length === 0 ? (
          <p className="history-empty mb-0">Aktif teslimat riski bulunmuyor.</p>
        ) : (
          <div className="production-risk-list">
            {dueRiskItems.map(({ item, due }) => (
              <button
                className={`production-risk-row production-risk-${due.tone}`}
                key={item.id}
                onClick={() => onOpenRecord?.(scopeType, item)}
                type="button"
              >
                <span className="production-row-main">
                  <strong>{item.customer} · {item[nameField]}</strong>
                  <small>
                    Termin: {formatDate(item.due_date)} · {item.status || "Bekliyor"}
                  </small>
                </span>
                <span className={`due-badge due-badge-${due.tone}`}>{due.label}</span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
