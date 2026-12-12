import { useEffect, useMemo, useRef, useState } from "react";
import {
  createRecord,
  loadProductionLogsBatch,
  loadRecords,
  RECORD_TYPES,
  updateRecord,
  updateRecordFlags,
  deleteRecord,
  getPhotoUrls,
  loadAttachments,
  PRODUCTION_STATUSES,
} from "../data/records";
import {
  ProductionInsights,
  ProductionKpiGrid,
} from "./ProductionOverview";
import RecordDetails from "./RecordDetails";
import RecordForm from "./RecordForm";
import RecordTable from "./RecordTable";
import { getDueInfo, getTodayInIstanbul } from "../utils/dates";

const VIEWS = ["orders", "samples", "production", "archive"];
const VIEW_LABELS = {
  orders: "Siparişler",
  samples: "Numuneler",
  production: "Üretim Takibi",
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
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadVersion, setReloadVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [formState, setFormState] = useState(null);
  const [detailState, setDetailState] = useState(null);
  const [deleteState, setDeleteState] = useState(null);
  const [photoUrls, setPhotoUrls] = useState({});
  const [attachmentCounts, setAttachmentCounts] = useState({});
  const [toasts, setToasts] = useState([]);
  const [archiveSubView, setArchiveSubView] = useState("orders");
  const [productionScope, setProductionScope] = useState("orders");
  const [productionLogsByScope, setProductionLogsByScope] = useState({
    orders: {},
    samples: {},
  });
  const mutationLock = useRef(false);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!actionError) return undefined;
    const timer = window.setTimeout(() => setActionError(""), 5000);
    return () => window.clearTimeout(timer);
  }, [actionError]);

  function showToast(message, tone = "success") {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, tone === "danger" ? 5000 : 3000);
  }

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

  useEffect(() => {
    let active = true;
    const paths = [
      ...records.orders,
      ...records.samples,
    ].flatMap((record) => [1, 2, 3]
      .map((slot) => record[`photo_${slot}_path`])
      .filter(Boolean));
    if (!paths.length) {
      setPhotoUrls({});
      return () => {
        active = false;
      };
    }
    getPhotoUrls(paths).then((urls) => {
      if (active) setPhotoUrls(urls);
    });
    return () => {
      active = false;
    };
  }, [records]);

  useEffect(() => {
    let active = true;
    const pairs = [
      ...records.orders.map((record) => ["orders", record.id]),
      ...records.samples.map((record) => ["samples", record.id]),
    ];
    Promise.all(pairs.map(async ([type, id]) => {
      try {
        const items = await loadAttachments(type, id);
        return [`${type}-${id}`, items.length];
      } catch {
        return [`${type}-${id}`, 0];
      }
    })).then((entries) => {
      if (active) setAttachmentCounts(Object.fromEntries(entries));
    });
    return () => { active = false; };
  }, [records]);

  useEffect(() => {
    if (view !== "production") return undefined;
    let active = true;
    const activeIds = records[productionScope]
      .filter((record) => !record.is_archived)
      .map((record) => record.id);

    loadProductionLogsBatch(productionScope, activeIds)
      .then((grouped) => {
        if (active) {
          setProductionLogsByScope((current) => ({
            ...current,
            [productionScope]: grouped,
          }));
        }
      })
      .catch(() => {
        if (active) {
          setProductionLogsByScope((current) => ({
            ...current,
            [productionScope]: {},
          }));
        }
      });

    return () => {
      active = false;
    };
  }, [view, productionScope, records]);

  const activeOrders = records.orders.filter(
    (record) => !record.is_archived
  );
  const activeSamples = records.samples.filter(
    (record) => !record.is_archived
  );
  const completedCount = [...records.orders, ...records.samples].filter(
    (record) => record.is_completed
  ).length;

  const filteredItems = useMemo(() => {
    const sourceType = view === "production" ? productionScope : view;
    const items =
      view === "archive"
        ? [
            ...records[archiveSubView]
              .filter((record) => record.is_archived)
              .map((record) => ({ type: archiveSubView, record })),
          ]
        : records[sourceType]
            .filter((record) => !record.is_archived)
            .map((record) => ({ type: sourceType, record }));

    const normalizedSearch = search.trim().toLocaleLowerCase("tr-TR");
    const filtered = items.filter(({ type, record }) => {
      const matchesSearch =
        !normalizedSearch ||
        `${record.customer ?? ""} ${getRecordName(type, record)}`
          .toLocaleLowerCase("tr-TR")
          .includes(normalizedSearch);
      const matchesCustomer =
        !customerFilter || record.customer === customerFilter;
      const matchesStatus =
        !statusFilter ||
        (statusFilter === "__overdue"
          ? Boolean(getDueInfo(record)?.isOverdue)
          : (record.status || "Bekliyor") === statusFilter);
      return matchesSearch && matchesCustomer && matchesStatus;
    });

    return sortByDueDate(filtered, sortDirection);
  }, [view, archiveSubView, productionScope, records, search, customerFilter, statusFilter, sortDirection]);

  const customers = useMemo(() => {
    const sourceType = view === "production" ? productionScope : view;
    const source =
      view === "archive"
        ? records[archiveSubView].filter((record) => record.is_archived)
        : records[sourceType].filter(
            (record) => !record.is_archived
          );
    return [...new Set(source.map((record) => record.customer).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, "tr"));
  }, [view, archiveSubView, productionScope, records]);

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
      showToast(successMessage);
      return { ok: true, record: updatedRecord };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "İşlem tamamlanamadı.";
      setActionError(message);
      showToast(message, "danger");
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

  function handleUncomplete(type, record) {
    void runMutation(
      () => updateRecordFlags(type, record.id, { is_completed: false }),
      `${RECORD_TYPES[type].label} tekrar aktif üretim durumuna alındı.`,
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

  function handleDeleteRequest(type, record) {
    setDeleteState({ type, record, stage: 1 });
  }

  async function handlePermanentDelete() {
    if (!deleteState || deleteState.stage !== 2) return;
    const { type, record } = deleteState;
    setBusy(true);
    setActionError("");
    try {
      await deleteRecord(type, record.id);
      setRecords((current) => ({
        ...current,
        [type]: current[type].filter((item) => item.id !== record.id),
      }));
      setDeleteState(null);
      showToast(`${RECORD_TYPES[type].label} kalıcı olarak silindi.`);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Kayıt kalıcı olarak silinemedi.";
      setActionError(message);
      showToast(message, "danger");
    } finally {
      setBusy(false);
    }
  }

  function handleProductionFilter(type, status) {
    setView("production");
    setProductionScope(type);
    setSearch("");
    setCustomerFilter("");
    setStatusFilter(status);
    setDetailState(null);
  }

  function handleViewChange(nextView) {
    setView(nextView);
    setSearch("");
    setCustomerFilter("");
    setStatusFilter("");
  }

  function handleReprocess(type, sourceRecord) {
    const config = RECORD_TYPES[type];
    const customer = String(sourceRecord.customer ?? "").trim();
    const originalName = String(sourceRecord[config.nameField] ?? "").trim();
    const baseName = originalName.replace(/\s*\(\d+\)\s*$/, "").trim();
    const allRecords = [...records[type]];
    let highest = 1;
    for (const item of allRecords) {
      if (String(item.customer ?? "").trim() !== customer) continue;
      const itemName = String(item[config.nameField] ?? "").trim();
      if (itemName === baseName) {
        highest = Math.max(highest, 1);
        continue;
      }
      const match = itemName.match(/^(.+?)\s*\((\d+)\)$/);
      if (match && match[1].trim() === baseName) {
        highest = Math.max(highest, Number(match[2]));
      }
    }

    const copiedRecord = {
      ...sourceRecord,
      id: undefined,
      [config.nameField]: highest === 1
        ? `${baseName} (2)`
        : `${baseName} (${highest + 1})`,
      is_completed: false,
      is_archived: false,
      completed_at: null,
      status: "Bekliyor",
      source_order_id: type === "orders" ? sourceRecord.id : null,
      source_sample_id: type === "samples" ? sourceRecord.id : null,
      photo_1_path: sourceRecord.photo_1_path,
      photo_2_path: sourceRecord.photo_2_path,
      photo_3_path: sourceRecord.photo_3_path,
      main_photo_slot: sourceRecord.main_photo_slot,
    };
    setDetailState(null);
    setFormState({ type, record: copiedRecord, reprocess: true });
  }

  function handleConvertSampleToOrder(sourceRecord) {
    const baseName = String(sourceRecord.product_name ?? "").trim();
    const customer = String(sourceRecord.customer ?? "").trim();
    let highest = 1;
    for (const item of records.orders) {
      if (String(item.customer ?? "").trim() !== customer) continue;
      const itemName = String(item.order_name ?? "").trim();
      if (itemName === baseName) highest = Math.max(highest, 1);
      const match = itemName.match(/^(.+?)\s*\((\d+)\)$/);
      if (match && match[1].trim() === baseName) {
        highest = Math.max(highest, Number(match[2]));
      }
    }
    const orderName = highest === 1 ? baseName : `${baseName} (${highest + 1})`;
    setDetailState(null);
    setFormState({
      type: "orders",
      reprocess: true,
      record: {
        ...sourceRecord,
        id: undefined,
        customer: sourceRecord.customer,
        order_name: orderName,
        quantity: 1,
        order_date: getTodayInIstanbul(),
        due_date: "",
        product_name: sourceRecord.product_name,
        is_completed: false,
        is_archived: false,
        completed_at: null,
        status: "Bekliyor",
        source_sample_id: sourceRecord.id,
        source_order_id: null,
      },
    });
  }

  const activeTitle =
    view === "archive"
      ? "Arşiv kayıtları"
      : view === "production"
        ? `${RECORD_TYPES[productionScope].pluralLabel} Üretim Takibi`
        : RECORD_TYPES[view].pluralLabel;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <div className="brand-lockup">
            <span className="navbar-brand-mark" aria-label="Mod Display Fabrika">
              <strong>MOD</strong><b>DISPLAY</b>
              <small>FABRİKA</small>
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

        {view === "archive" && (
          <div className="archive-tabs" role="tablist" aria-label="Arşiv türü">
            {["orders", "samples"].map((item) => (
              <button
                aria-selected={archiveSubView === item}
                className={`archive-tab${archiveSubView === item ? " is-active" : ""}`}
                key={item}
                onClick={() => {
                  setArchiveSubView(item);
                  setSearch("");
                  setCustomerFilter("");
                }}
                role="tab"
                type="button"
              >
                {RECORD_TYPES[item].pluralLabel} Arşivi
              </button>
            ))}
          </div>
        )}

        {view === "production" && (
          <section className="production-dashboard-panel" aria-label="Üretim yönetim paneli">
            <ProductionKpiGrid
              activeFilter={statusFilter}
              onFilterSelect={(_, nextStatus) =>
                setStatusFilter((current) =>
                  nextStatus && current === nextStatus ? "" : nextStatus
                )
              }
              onScopeChange={(nextScope) => {
                setProductionScope(nextScope);
                setSearch("");
                setCustomerFilter("");
                setStatusFilter("");
              }}
              records={records[productionScope]}
              scopeType={productionScope}
            />
            <ProductionInsights
              logsByRecordId={productionLogsByScope[productionScope] || {}}
              onFilterSelect={(_, nextStatus) =>
                setStatusFilter((current) =>
                  nextStatus && current === nextStatus ? "" : nextStatus
                )
              }
              onOpenRecord={(scope, record) =>
                setDetailState({ type: scope, record, tab: "production" })
              }
              records={records[productionScope]}
              scopeType={productionScope}
            />
          </section>
        )}

        <section aria-labelledby="records-title" className="records-section">
          <div className="records-section-heading">
            <div>
              <p className="eyebrow">
                {view === "archive"
                  ? "Tamamlanan ve arşivlenen"
                  : view === "production"
                    ? "Üretim ve sevkiyat izleme"
                    : "Kayıt yönetimi"}
              </p>
              <h2 id="records-title">{activeTitle}</h2>
            </div>
            {view !== "archive" && (
              <button
                className="btn btn-primary"
                onClick={() =>
                  setFormState({
                    type: view === "production" ? productionScope : view,
                    record: null,
                  })
                }
                type="button"
              >
                <span aria-hidden="true">+</span> Yeni {RECORD_TYPES[view === "production" ? productionScope : view].label.toLocaleLowerCase("tr-TR")}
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
            {view !== "archive" && (
              <label className="customer-filter">
                <span className="visually-hidden">Üretim durumuna göre filtrele</span>
                <select
                  className="form-select"
                  onChange={(event) => setStatusFilter(event.target.value)}
                  value={statusFilter}
                >
                  <option value="">Tüm üretim durumları</option>
                  {PRODUCTION_STATUSES.map((status) => (
                    <option key={status} value={status}>{status}</option>
                  ))}
                  <option value="__overdue">Gecikenler</option>
                </select>
              </label>
            )}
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
              onUncomplete={handleUncomplete}
              onDetails={(type, record) =>
                setDetailState({
                  type,
                  record,
                  tab: view === "production" ? "production" : "info",
                })
              }
              onDelete={handleDeleteRequest}
              onRestore={handleRestore}
              photoUrls={photoUrls}
              attachmentCounts={attachmentCounts}
            />
          )}
        </section>

        <footer className="app-footer">
          <span>MOD DISPLAY · Üretim Takip</span>
          <span>{session?.user?.id ? "Güvenli oturum" : "Oturum doğrulanıyor"}</span>
        </footer>
      </main>

      <div className="toast-stack" aria-live="polite" aria-atomic="false">
        {toasts.map((toast) => (
          <div className={`app-toast app-toast-${toast.tone}`} key={toast.id} role={toast.tone === "danger" ? "alert" : "status"}>
            {toast.message}
            <button
              aria-label="Bildirim kapat"
              className="btn-close"
              onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}
              type="button"
            />
          </div>
        ))}
      </div>

      {deleteState && (
        <div
          className="record-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy) setDeleteState(null);
          }}
          role="presentation"
        >
          <section className="record-modal delete-confirm-modal" role="alertdialog" aria-modal="true">
            <p className="eyebrow">Kalıcı silme</p>
            {deleteState.stage === 1 ? (
              <>
                <h2 className="h5">Bu kaydı silmek istediğinize emin misiniz?</h2>
                <p className="text-secondary">
                  {deleteState.record.customer} · {deleteState.record[RECORD_TYPES[deleteState.type].nameField]}
                </p>
              </>
            ) : (
              <>
                <h2 className="h5">Bu işlem kalıcıdır.</h2>
                <p className="text-secondary">
                  Kayıt ve ilişkili bilgiler silinecektir. Bu işlemi geri alamazsınız. Devam etmek istiyor musunuz?
                </p>
              </>
            )}
            <div className="record-form-actions">
              <button
                className="btn btn-outline-secondary"
                disabled={busy}
                onClick={() => setDeleteState(null)}
                type="button"
              >
                İptal
              </button>
              {deleteState.stage === 1 ? (
                <button
                  className="btn btn-danger"
                  onClick={() => setDeleteState((current) => ({ ...current, stage: 2 }))}
                  type="button"
                >
                  Devam et
                </button>
              ) : (
                <button
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={handlePermanentDelete}
                  type="button"
                >
                  {busy ? "Siliniyor..." : "Kalıcı olarak sil"}
                </button>
              )}
            </div>
          </section>
        </div>
      )}

      {formState && (
        <RecordForm
          key={`${formState.type}-${formState.record?.id ?? "new"}`}
          onClose={() => setFormState(null)}
          onSave={handleSave}
          record={formState.record}
          reprocess={formState.reprocess}
          type={formState.type}
        />
      )}
      {detailState && (
        <RecordDetails
          key={`${detailState.type}-${detailState.record.id}`}
          allRecords={records}
          initialTab={detailState.tab || "info"}
          onClose={() => setDetailState(null)}
          record={detailState.record}
          type={detailState.type}
          userId={session?.user?.id}
          onRecordChange={(updated) => {
            setRecords((current) => ({
              ...current,
              [detailState.type]: current[detailState.type].map((item) =>
                item.id === updated.id ? updated : item
              ),
            }));
            setDetailState((current) =>
              current ? { ...current, record: updated } : current
            );
          }}
          onSelectRecord={(targetType, targetRecord, tab = "production") =>
            setDetailState({ type: targetType, record: targetRecord, tab })
          }
          onReprocess={handleReprocess}
          onConvertToOrder={handleConvertSampleToOrder}
          onProductionFilter={handleProductionFilter}
        />
      )}
    </div>
  );
}
