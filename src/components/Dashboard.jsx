import { useEffect, useMemo, useRef, useState } from "react";
import {
  createRecord,
  loadRecords,
  RECORD_TYPES,
  updateRecord,
  updateRecordFlags,
} from "../data/records";
import RecordDetails from "./RecordDetails";
import RecordForm from "./RecordForm";
import RecordTable from "./RecordTable";
import SupabaseConnectionCheck from "./SupabaseConnectionCheck";

const VIEWS = ["orders", "samples", "archive"];
const VIEW_LABELS = {
  orders: "Siparişler",
  samples: "Numuneler",
  archive: "Arşiv",
};

function getRecordName(type, record) {
  return record[RECORD_TYPES[type].nameField] ?? "";
}

function sortByDueDate(items, direction) {
  const multiplier = direction === "asc" ? 1 : -1;
  return [...items].sort((left, right) => {
    const leftDate = left.record.due_date;
    const rightDate = right.record.due_date;
    if (!leftDate && !rightDate) return 0;
    if (!leftDate) return 1;
    if (!rightDate) return -1;
    return leftDate.localeCompare(rightDate) * multiplier;
  });
}

function RecordCount({ label, value, tone }) {
  return (
    <article className={`summary-card summary-card-${tone}`}>
      <span className="summary-label">{label}</span>
      <strong className="summary-value">{value}</strong>
    </article>
  );
}

export default function Dashboard({ session, onSignOut, signOutError }) {
  const [records, setRecords] = useState({ orders: [], samples: [] });
  const [view, setView] = useState("orders");
  const [search, setSearch] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [sortDirection, setSortDirection] = useState("asc");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadVersion, setReloadVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [formState, setFormState] = useState(null);
  const [detailState, setDetailState] = useState(null);
  const mutationLock = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");

    loadRecords()
      .then((result) => {
        if (active) setRecords(result);
      })
      .catch((error) => {
        if (active) {
          setLoadError(
            error instanceof Error ? error.message : "Kayıtlar yüklenemedi."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadVersion]);

  const activeOrders = records.orders.filter(
    (record) => !record.is_completed && !record.is_archived
  );
  const activeSamples = records.samples.filter(
    (record) => !record.is_completed && !record.is_archived
  );
  const completedCount = [...records.orders, ...records.samples].filter(
    (record) => record.is_completed
  ).length;

  const filteredItems = useMemo(() => {
    const items =
      view === "archive"
        ? [
            ...records.orders
              .filter((record) => record.is_completed || record.is_archived)
              .map((record) => ({ type: "orders", record })),
            ...records.samples
              .filter((record) => record.is_completed || record.is_archived)
              .map((record) => ({ type: "samples", record })),
          ]
        : records[view]
            .filter((record) => !record.is_completed && !record.is_archived)
            .map((record) => ({ type: view, record }));

    const normalizedSearch = search.trim().toLocaleLowerCase("tr-TR");
    const filtered = items.filter(({ type, record }) => {
      const matchesSearch =
        !normalizedSearch ||
        `${record.customer ?? ""} ${getRecordName(type, record)}`
          .toLocaleLowerCase("tr-TR")
          .includes(normalizedSearch);
      const matchesCustomer =
        !customerFilter || record.customer === customerFilter;
      return matchesSearch && matchesCustomer;
    });

    return sortByDueDate(filtered, sortDirection);
  }, [view, records, search, customerFilter, sortDirection]);

  const customers = useMemo(() => {
    const source =
      view === "archive"
        ? [...records.orders, ...records.samples].filter(
            (record) => record.is_completed || record.is_archived
          )
        : records[view].filter(
            (record) => !record.is_completed && !record.is_archived
          );
    return [...new Set(source.map((record) => record.customer).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, "tr"));
  }, [view, records]);

  async function runMutation(action, successMessage, type) {
    if (mutationLock.current) {
      return { ok: false, message: "Önce devam eden işlemin tamamlanmasını bekleyin." };
    }

    mutationLock.current = true;
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      const updatedRecord = await action();
      setRecords((current) => ({
        ...current,
        [type]: [
          updatedRecord,
          ...current[type].filter((record) => record.id !== updatedRecord.id),
        ],
      }));
      setDetailState((current) =>
        current?.type === type && current.record.id === updatedRecord.id
          ? { ...current, record: updatedRecord }
          : current
      );
      setNotice(successMessage);
      return { ok: true, record: updatedRecord };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "İşlem tamamlanamadı.";
      setActionError(message);
      return { ok: false, message };
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  async function handleSave(type, id, values) {
    return runMutation(
      () => (id ? updateRecord(type, id, values) : createRecord(type, values)),
      id ? `${RECORD_TYPES[type].label} güncellendi.` : `${RECORD_TYPES[type].label} kaydedildi.`,
      type
    );
  }

  function handleComplete(type, record) {
    void runMutation(
      () => updateRecordFlags(type, record.id, { is_completed: true }),
      `${RECORD_TYPES[type].label} tamamlandı.`,
      type
    );
  }

  function handleArchive(type, record) {
    void runMutation(
      () => updateRecordFlags(type, record.id, { is_archived: true }),
      `${RECORD_TYPES[type].label} arşive taşındı.`,
      type
    );
  }

  function handleRestore(type, record) {
    void runMutation(
      () =>
        updateRecordFlags(type, record.id, {
          is_completed: false,
          is_archived: false,
        }),
      `${RECORD_TYPES[type].label} tekrar aktif hale getirildi.`,
      type
    );
  }

  function handleViewChange(nextView) {
    setView(nextView);
    setSearch("");
    setCustomerFilter("");
  }

  const activeTitle =
    view === "archive" ? "Arşiv kayıtları" : RECORD_TYPES[view].pluralLabel;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <div className="brand-lockup">
            <span aria-hidden="true" className="brand-mark">MD</span>
            <span>
              <strong>MOD DISPLAY</strong>
              <small>SİPARİŞ & ÜRETİM TAKİP</small>
            </span>
          </div>
          <div className="header-actions">
            <span className="signed-in-label">Oturum açık</span>
            <button className="btn btn-outline-light btn-sm" onClick={onSignOut} type="button">
              Çıkış Yap
            </button>
          </div>
        </div>
      </header>

      <main className="dashboard-container" id="top">
        <section className="dashboard-intro">
          <div>
            <p className="eyebrow">Üretim operasyonları</p>
            <h1>Genel özet</h1>
            <p className="dashboard-description">
              Siparişleri, numuneleri ve üretim adımlarını tek yerden takip edin.
            </p>
          </div>
          <div className="user-chip">
            <span className="user-chip-dot" />
            <span>Yetkili oturum</span>
          </div>
        </section>

        {signOutError && <div className="alert alert-danger" role="alert">{signOutError}</div>}

        <section aria-label="Genel özet" className="summary-grid">
          <RecordCount label="Aktif sipariş" tone="blue" value={activeOrders.length} />
          <RecordCount label="Aktif numune" tone="amber" value={activeSamples.length} />
          <RecordCount label="Tamamlanan kayıt" tone="green" value={completedCount} />
        </section>

        <div className="connection-check-wrap">
          <SupabaseConnectionCheck />
        </div>

        <nav aria-label="Ana menü" className="dashboard-nav">
          {VIEWS.map((item) => (
            <button
              aria-current={view === item ? "page" : undefined}
              className={`dashboard-nav-link${view === item ? " is-active" : ""}`}
              key={item}
              onClick={() => handleViewChange(item)}
              type="button"
            >
              {VIEW_LABELS[item]}
            </button>
          ))}
        </nav>

        <section aria-labelledby="records-title" className="records-section">
          <div className="records-section-heading">
            <div>
              <p className="eyebrow">{view === "archive" ? "Tamamlanan ve arşivlenen" : "Kayıt yönetimi"}</p>
              <h2 id="records-title">{activeTitle}</h2>
            </div>
            {view !== "archive" && (
              <button
                className="btn btn-primary"
                onClick={() => setFormState({ type: view, record: null })}
                type="button"
              >
                <span aria-hidden="true">+</span> Yeni {RECORD_TYPES[view].label.toLocaleLowerCase("tr-TR")}
              </button>
            )}
          </div>

          <div className="record-toolbar">
            <label className="search-field">
              <span className="visually-hidden">Müşteri veya kayıt adına göre ara</span>
              <span aria-hidden="true" className="search-icon">⌕</span>
              <input
                className="form-control"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Müşteri veya kayıt adıyla ara"
                type="search"
                value={search}
              />
            </label>
            <label className="customer-filter">
              <span className="visually-hidden">Müşteriye göre filtrele</span>
              <select
                className="form-select"
                onChange={(event) => setCustomerFilter(event.target.value)}
                value={customerFilter}
              >
                <option value="">Tüm müşteriler</option>
                {customers.map((customer) => (
                  <option key={customer} value={customer}>{customer}</option>
                ))}
              </select>
            </label>
            <button
              aria-label={`Termin tarihine göre sırala (${sortDirection === "asc" ? "artan" : "azalan"})`}
              className="btn btn-outline-secondary sort-button"
              onClick={() => setSortDirection((current) => current === "asc" ? "desc" : "asc")}
              type="button"
            >
              Termin {sortDirection === "asc" ? "↑" : "↓"}
            </button>
          </div>

          {actionError && (
            <div className="alert alert-danger alert-dismissible" role="alert">
              {actionError}
              <button
                aria-label="Hata mesajını kapat"
                className="btn-close"
                onClick={() => setActionError("")}
                type="button"
              />
            </div>
          )}
          {notice && (
            <div className="alert alert-success alert-dismissible" role="status">
              {notice}
              <button
                aria-label="Bildirim mesajını kapat"
                className="btn-close"
                onClick={() => setNotice("")}
                type="button"
              />
            </div>
          )}

          {loading ? (
            <div className="loading-state" role="status">
              <span aria-hidden="true" className="spinner-border spinner-border-sm" />
              Kayıtlar yükleniyor...
            </div>
          ) : loadError ? (
            <div className="load-error">
              <div className="alert alert-danger mb-3" role="alert">{loadError}</div>
              <button
                className="btn btn-outline-primary"
                onClick={() => setReloadVersion((version) => version + 1)}
                type="button"
              >
                Yeniden dene
              </button>
            </div>
          ) : (
            <RecordTable
              archivedView={view === "archive"}
              busy={busy}
              items={filteredItems}
              onArchive={handleArchive}
              onComplete={handleComplete}
              onDetails={(type, record) => setDetailState({ type, record })}
              onEdit={(type, record) => setFormState({ type, record })}
              onRestore={handleRestore}
            />
          )}
        </section>

        <footer className="app-footer">
          <span>MOD DISPLAY · Üretim Takip</span>
          <span>{session?.user?.id ? "Güvenli oturum" : "Oturum doğrulanıyor"}</span>
        </footer>
      </main>

      {formState && (
        <RecordForm
          key={`${formState.type}-${formState.record?.id ?? "new"}`}
          onClose={() => setFormState(null)}
          onSave={handleSave}
          record={formState.record}
          type={formState.type}
        />
      )}
      {detailState && (
        <RecordDetails
          key={`${detailState.type}-${detailState.record.id}`}
          onClose={() => setDetailState(null)}
          record={detailState.record}
          type={detailState.type}
          userId={session?.user?.id}
        />
      )}
    </div>
  );
}
