import { useEffect, useRef, useState } from "react";
import {
  createProductionLog,
  deleteMaterialRow,
  loadMaterials,
  loadProductionLogs,
  PRODUCTION_STATUSES,
  RECORD_TYPES,
  saveMaterialRows,
  softDeleteProductionLog,
  updateProductionLog,
  updateProductionStatus,
  updateMaterialSupplyStatus,
  updateRecord,
} from "../data/records";
import { formatDate, formatTimestamp } from "../utils/dates";
import PhotoManager from "./PhotoManager";
import PrintOrder from "./PrintOrder";
import AttachmentManager from "./AttachmentManager";
import {
  formatPalletInfo,
  getRequiredPalletCount,
  PALLET_SIZES,
  parsePalletInfo,
} from "../utils/pallet";
import {
  COVER_TYPES,
  formatPackageInfo,
  parsePackageInfo,
  WAVE_QUALITIES,
} from "../utils/package";

const TABS = [
  ["info", "Sipariş Bilgileri"],
  ["materials", "Malzeme Dökümü"],
  ["production", "Üretim Takibi"],
];

export default function RecordDetails({ type, record, userId, onClose, onRecordChange, onReprocess, onConvertToOrder }) {
  const config = RECORD_TYPES[type];
  const [activeTab, setActiveTab] = useState("info");
  const [currentRecord, setCurrentRecord] = useState(record);
  const [logs, setLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logError, setLogError] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editingDescription, setEditingDescription] = useState("");
  const [productionStatus, setProductionStatus] = useState(
    record.status || "Bekliyor"
  );
  const [productionNote, setProductionNote] = useState("");
  const [materials, setMaterials] = useState([]);
  const [loadingMaterials, setLoadingMaterials] = useState(false);
  const [materialError, setMaterialError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [materialEditing, setMaterialEditing] = useState(false);
  const [materialReviewOpen, setMaterialReviewOpen] = useState(false);
  const [materialSnapshot, setMaterialSnapshot] = useState([]);
  const [editMode, setEditMode] = useState(false);
  const [editValues, setEditValues] = useState({});
  const lock = useRef(false);

  useEffect(() => {
    setCurrentRecord(record);
    setProductionStatus(record.status || "Bekliyor");
  }, [record]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!logError && !materialError) return undefined;
    const timer = window.setTimeout(() => {
      setLogError("");
      setMaterialError("");
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [logError, materialError]);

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
          setLogError(error instanceof Error ? error.message : "Üretim geçmişi yüklenemedi.");
        }
      })
      .finally(() => {
        if (active) setLoadingLogs(false);
      });
    return () => {
      active = false;
    };
  }, [type, record.id]);

  useEffect(() => {
    if (activeTab !== "materials") return;
    let active = true;
    setLoadingMaterials(true);
    setMaterialError("");
    loadMaterials(type, record.id)
      .then((result) => {
        if (active) setMaterials(result);
      })
      .catch((error) => {
        if (active) {
          setMaterialError(error instanceof Error ? error.message : "Malzeme dökümü yüklenemedi.");
        }
      })
      .finally(() => {
        if (active) setLoadingMaterials(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab, type, record.id]);

  function updateRecordFromChild(next) {
    setCurrentRecord(next);
    onRecordChange?.(next);
  }

  function startEdit() {
    const pallet = parsePalletInfo(currentRecord.pallet_info);
    const packageInfo = parsePackageInfo(currentRecord.package_size);
    setEditValues({
      customer: currentRecord.customer || "",
      [config.nameField]: currentRecord[config.nameField] || "",
      quantity: currentRecord.quantity || 1,
      color_ral: currentRecord.color_ral || "",
      order_date: currentRecord.order_date || "",
      due_date: currentRecord.due_date || "",
      notes: currentRecord.notes || "",
      package_size: currentRecord.package_size || "",
      package_measure: packageInfo.package_size,
      package_capacity: packageInfo.package_capacity,
      cover_type: packageInfo.cover_type,
      wave_quality: packageInfo.wave_quality,
      pallet_info: currentRecord.pallet_info || "",
      pallet_size: pallet.pallet_size,
      pallet_capacity: pallet.pallet_capacity,
    });
    setEditMode(true);
  }

  function cancelEdit() {
    setEditMode(false);
    setEditValues({});
  }

  async function saveBasicEdit(event) {
    event.preventDefault();
    if (Boolean(editValues.pallet_size) !== Boolean(editValues.pallet_capacity)) {
      setLogError("Palet tipi ve 1 palete kaç adet alanları birlikte doldurulmalı.");
      return;
    }
    if (
      editValues.pallet_capacity &&
      (!Number.isInteger(Number(editValues.pallet_capacity)) ||
        Number(editValues.pallet_capacity) < 1)
    ) {
      setLogError("1 palete kaç adet alanına pozitif tam sayı girin.");
      return;
    }
    if (
      editValues.package_capacity &&
      (!Number.isInteger(Number(editValues.package_capacity)) ||
        Number(editValues.package_capacity) < 1)
    ) {
      setLogError("Koli içi adet alanına pozitif tam sayı girin.");
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      const updated = await updateRecord(type, record.id, {
        ...editValues,
        package_size: formatPackageInfo(
          editValues.package_measure,
          editValues.package_capacity,
          editValues.cover_type,
          editValues.wave_quality
        ),
        pallet_info: formatPalletInfo(
          editValues.pallet_size,
          editValues.pallet_capacity,
          editValues.quantity
        ),
      });
      updateRecordFromChild(updated);
      setEditMode(false);
      setNotice("Kayıt bilgileri güncellendi.");
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Kayıt güncellenemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function refreshLogs() {
    setLoadingLogs(true);
    setLogError("");
    try {
      setLogs(await loadProductionLogs(type, record.id));
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Üretim geçmişi yüklenemedi.");
    } finally {
      setLoadingLogs(false);
    }
  }

  async function handleAddLog(event) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      await createProductionLog(type, record.id, newDescription, userId);
      setNewDescription("");
      setNotice("Üretim bilgisi kaydedildi.");
      await refreshLogs();
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Üretim bilgisi kaydedilemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleStatusUpdate(event) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      const updated = await updateProductionStatus(
        type,
        record.id,
        productionStatus,
        productionNote,
        currentRecord
      );
      updateRecordFromChild(updated);
      setProductionStatus(updated.status);
      setProductionNote("");
      setNotice(
        updated.is_completed
          ? "Üretim tamamlandı olarak işaretlendi."
          : "Üretim bilgisi kaydedildi."
      );
      await refreshLogs();
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Üretim durumu güncellenemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleUpdateLog(event, logId) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      await updateProductionLog(logId, editingDescription, userId);
      setEditingId(null);
      setEditingDescription("");
      setNotice("Üretim geçmişi güncellendi.");
      await refreshLogs();
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Üretim geçmişi güncellenemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleSoftDeleteLog(logId) {
    if (lock.current) return;
    if (!window.confirm("Bu üretim geçmişi kaydını gizlemek istiyor musunuz?")) return;
    lock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      await softDeleteProductionLog(logId, userId);
      setNotice("Üretim geçmişi kaydı gizlendi.");
      await refreshLogs();
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Üretim geçmişi silinemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function addMaterialRow() {
    setMaterials((current) => [
      ...current,
      {
        id: null,
        part_name: "",
        material_type: "",
        measure: "",
        quantity: 1,
      },
    ]);
  }

  function startMaterialEdit() {
    setMaterialSnapshot(materials.map((row) => ({ ...row })));
    setMaterialEditing(true);
  }

  function cancelMaterialEdit() {
    setMaterials(materialSnapshot);
    setMaterialEditing(false);
  }

  function moveMaterial(index, direction) {
    setMaterials((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function updateMaterialRow(index, field, value) {
    setMaterials((current) =>
      current.map((row, rowIndex) =>
        rowIndex === index ? { ...row, [field]: value } : row
      )
    );
  }

  async function handleSupplyStatusChange(index, field, checked) {
    const row = materials[index];
    if (!row?.id || lock.current) return;
    lock.current = true;
    setBusy(true);
    setMaterialError("");
    setNotice("");

    const nextOrdered = field === "is_ordered"
      ? checked
      : Boolean(row.is_ordered || checked);
    const nextReceived = field === "is_received"
      ? checked
      : checked
        ? row.is_received
        : false;

    setMaterials((current) =>
      current.map((item, rowIndex) =>
        rowIndex === index
          ? {
              ...item,
              is_ordered: nextOrdered,
              is_received: nextReceived,
            }
          : item
      )
    );

    try {
      await updateMaterialSupplyStatus(type, row.id, field, checked);
      setNotice(field === "is_ordered"
        ? checked ? "Malzeme sipariş verildi olarak işaretlendi." : "Malzeme sipariş verilmedi olarak güncellendi."
        : checked ? "Malzeme teslim alındı olarak işaretlendi." : "Malzeme teslim alınmadı olarak güncellendi.");
    } catch (error) {
      setMaterials((current) =>
        current.map((item, rowIndex) =>
          rowIndex === index
            ? {
                ...item,
                is_ordered: Boolean(row.is_ordered),
                is_received: Boolean(row.is_received),
              }
            : item
        )
      );
      setMaterialError(error instanceof Error ? error.message : "Malzeme tedarik durumu güncellenemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function removeMaterialRow(row, index) {
    if (lock.current) return;
    if (!row.id) {
      setMaterials((current) => current.filter((_, rowIndex) => rowIndex !== index));
      return;
    }
    lock.current = true;
    setBusy(true);
    setMaterialError("");
    setNotice("");
    try {
      await deleteMaterialRow(type, row.id);
      setMaterials((current) => current.filter((_, rowIndex) => rowIndex !== index));
      setNotice("Malzeme satırı silindi.");
    } catch (error) {
      setMaterialError(error instanceof Error ? error.message : "Malzeme satırı silinemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleSaveMaterials(event) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMaterialError("");
    setNotice("");
    try {
      const saved = await saveMaterialRows(type, record.id, materials);
      setMaterials(saved);
      setMaterialEditing(false);
      setNotice("Malzeme dökümü kaydedildi.");
    } catch (error) {
      setMaterialError(error instanceof Error ? error.message : "Malzeme dökümü kaydedilemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function printRecord() {
    window.print();
  }

  const totalQuantity = materials.reduce(
    (total, row) => total + (Number(row.quantity) || 0),
    0
  );
  const orderedMaterialCount = materials.filter((row) => row.is_ordered).length;
  const receivedMaterialCount = materials.filter((row) => row.is_received).length;
  const packageInfo = parsePackageInfo(currentRecord.package_size);
  const palletInfo = parsePalletInfo(currentRecord.pallet_info);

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
              {currentRecord[config.nameField]}
            </h2>
          </div>
          <div className="detail-header-actions">
            {!editMode && (
              <button className="btn btn-sm btn-primary" onClick={startEdit} type="button">
                Düzenle
              </button>
            )}
            {type === "samples" && !currentRecord.is_archived && (
              <button
                className="btn btn-sm btn-primary"
                onClick={() => onConvertToOrder?.(currentRecord)}
                type="button"
              >
                Sipariş Olarak İşleme Al
              </button>
            )}
            {currentRecord.is_archived && (
              <button
                className="btn btn-sm btn-primary"
                onClick={() => onReprocess?.(type, currentRecord)}
                type="button"
              >
                Tekrar İşleme Al
              </button>
            )}
            <button className="btn btn-sm btn-outline-secondary" onClick={printRecord} type="button">
              PDF / Yazdır
            </button>
            <button
              aria-label="Detayları kapat"
              className="btn-close"
              disabled={busy}
              onClick={onClose}
              type="button"
            />
          </div>
        </div>

        {logError && <div className="alert alert-danger" role="alert">{logError}</div>}
        {notice && <div className="alert alert-success" role="status">{notice}</div>}

        <div className="detail-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              aria-selected={activeTab === id}
              className={`detail-tab${activeTab === id ? " is-active" : ""}`}
              key={id}
              onClick={() => setActiveTab(id)}
              role="tab"
              type="button"
            >
              {type === "orders" ? label : label.replace("Sipariş", "Numune")}
            </button>
          ))}
        </div>

        {activeTab === "info" && (
          <div className="detail-info-tab">
            {editMode ? (
              <form className="detail-edit-form" onSubmit={saveBasicEdit}>
                <div className="record-form-grid">
                  <label className="form-field">
                    <span>Müşteri</span>
                    <input className="form-control" required value={editValues.customer || ""} onChange={(event) => setEditValues((v) => ({ ...v, customer: event.target.value }))} />
                  </label>
                  <label className="form-field">
                    <span>{config.nameLabel}</span>
                    <input className="form-control" required value={editValues[config.nameField] || ""} onChange={(event) => setEditValues((v) => ({ ...v, [config.nameField]: event.target.value }))} />
                  </label>
                  <label className="form-field">
                    <span>Adet</span>
                    <input className="form-control" min="1" type="number" required value={editValues.quantity} onChange={(event) => setEditValues((v) => ({ ...v, quantity: event.target.value }))} />
                  </label>
                  <label className="form-field">
                    <span>Renk / RAL</span>
                    <input className="form-control" value={editValues.color_ral || ""} onChange={(event) => setEditValues((v) => ({ ...v, color_ral: event.target.value }))} />
                  </label>
                  {type === "orders" && (
                    <label className="form-field">
                      <span>Sipariş tarihi</span>
                      <input className="form-control" type="date" value={editValues.order_date || ""} onChange={(event) => setEditValues((v) => ({ ...v, order_date: event.target.value }))} />
                    </label>
                  )}
                  <label className="form-field">
                    <span>Termin tarihi</span>
                    <input className="form-control" type="date" value={editValues.due_date || ""} onChange={(event) => setEditValues((v) => ({ ...v, due_date: event.target.value }))} />
                  </label>
                  <fieldset className="form-field package-config form-field-wide">
                    <legend>Koli bilgileri</legend>
                    <div className="package-config-grid">
                      <label>
                        <span>Koli ölçüsü</span>
                        <input
                          className="form-control"
                          value={editValues.package_measure || ""}
                          onChange={(event) => setEditValues((v) => ({ ...v, package_measure: event.target.value }))}
                        />
                      </label>
                      <label>
                        <span>Koli içi adet</span>
                        <input
                          className="form-control"
                          min="1"
                          step="1"
                          type="number"
                          value={editValues.package_capacity || ""}
                          onChange={(event) => setEditValues((v) => ({ ...v, package_capacity: event.target.value }))}
                        />
                      </label>
                      <label>
                        <span>Kapak</span>
                        <select
                          className="form-select"
                          value={editValues.cover_type || ""}
                          onChange={(event) => setEditValues((v) => ({ ...v, cover_type: event.target.value }))}
                        >
                          <option value="">Seçiniz</option>
                          {COVER_TYPES.map((item) => (
                            <option key={item} value={item}>{item}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>Kalite</span>
                        <select
                          className="form-select"
                          value={editValues.wave_quality || ""}
                          onChange={(event) => setEditValues((v) => ({ ...v, wave_quality: event.target.value }))}
                        >
                          <option value="">Seçiniz</option>
                          {WAVE_QUALITIES.map((item) => (
                            <option key={item} value={item}>{item}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </fieldset>
                  <fieldset className="form-field pallet-config form-field-wide">
                    <legend>Palet bilgisi</legend>
                    <div className="pallet-config-grid">
                      <label>
                        <span>Palet tipi</span>
                        <select
                          className="form-select"
                          value={editValues.pallet_size || ""}
                          onChange={(event) => setEditValues((v) => ({ ...v, pallet_size: event.target.value }))}
                        >
                          <option value="">Seçiniz</option>
                          {PALLET_SIZES.map((size) => (
                            <option key={size} value={size}>{size}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>1 palete kaç adet</span>
                        <input
                          className="form-control"
                          min="1"
                          step="1"
                          type="number"
                          value={editValues.pallet_capacity || ""}
                          onChange={(event) => setEditValues((v) => ({ ...v, pallet_capacity: event.target.value }))}
                        />
                      </label>
                      <div className="pallet-total">
                        <span>Gerekli toplam palet</span>
                        <strong>{getRequiredPalletCount(editValues.quantity, editValues.pallet_capacity) ?? "—"}</strong>
                      </div>
                    </div>
                  </fieldset>
                  <label className="form-field form-field-wide">
                    <span>Genel not</span>
                    <textarea className="form-control" rows="4" value={editValues.notes || ""} onChange={(event) => setEditValues((v) => ({ ...v, notes: event.target.value }))} />
                  </label>
                </div>
                <div className="record-form-actions">
                  <button className="btn btn-outline-secondary" disabled={busy} onClick={cancelEdit} type="button">Vazgeç</button>
                  <button className="btn btn-primary" disabled={busy} type="submit">{busy ? "Kaydediliyor..." : "Değişiklikleri kaydet"}</button>
                </div>
              </form>
            ) : (
            <>
            <div className="record-detail-groups">
              <section className="record-detail-group">
                <h3>Sipariş Bilgileri</h3>
                <dl className="record-detail-grid">
                  <div><dt>Müşteri</dt><dd>{currentRecord.customer || "—"}</dd></div>
                  <div><dt>{config.nameLabel}</dt><dd>{currentRecord[config.nameField] || "—"}</dd></div>
                  <div><dt>Adet</dt><dd>{currentRecord.quantity ?? "—"}</dd></div>
                  <div><dt>Renk / RAL</dt><dd>{currentRecord.color_ral || "—"}</dd></div>
                  {type === "orders" && (
                    <div><dt>Sipariş tarihi</dt><dd>{formatDate(currentRecord.order_date)}</dd></div>
                  )}
                  <div><dt>Termin tarihi</dt><dd>{formatDate(currentRecord.due_date)}</dd></div>
                </dl>
              </section>

              <section className="record-detail-group">
                <h3>Koli Bilgileri</h3>
                <dl className="record-detail-grid">
                  <div><dt>Koli Ölçüsü</dt><dd>{packageInfo.package_size || "—"}</dd></div>
                  <div><dt>Koli İçi Adet</dt><dd>{packageInfo.package_capacity ? `${packageInfo.package_capacity} adet` : "—"}</dd></div>
                  <div><dt>Kapak</dt><dd>{packageInfo.cover_type || "—"}</dd></div>
                  <div><dt>Kalite</dt><dd>{packageInfo.wave_quality || "—"}</dd></div>
                </dl>
              </section>

              <section className="record-detail-group">
                <h3>Palet Bilgileri</h3>
                <dl className="record-detail-grid">
                  <div><dt>Palet Tipi</dt><dd>{palletInfo.pallet_size || "—"}</dd></div>
                  <div><dt>1 Palete Adet</dt><dd>{palletInfo.pallet_capacity ? `${palletInfo.pallet_capacity} adet` : "—"}</dd></div>
                  <div className="record-detail-wide">
                    <dt>Gerekli Toplam Palet</dt>
                    <dd>{getRequiredPalletCount(currentRecord.quantity, palletInfo.pallet_capacity) ?? "—"}</dd>
                  </div>
                </dl>
              </section>

              <section className="record-detail-group">
                <h3>Üretim ve Kayıt</h3>
                <dl className="record-detail-grid">
                  <div><dt>Üretim Durumu</dt><dd>{currentRecord.is_archived ? "ARŞİV" : (currentRecord.status || "—")}</dd></div>
                  <div>
                    <dt>Kayıt İşaretleri</dt>
                    <dd>{currentRecord.is_completed ? "Tamamlandı" : "Tamamlanmadı"} · {currentRecord.is_archived ? "Arşivde" : "Aktif"}</dd>
                  </div>
                  {currentRecord.completed_at && (
                    <div className="record-detail-wide"><dt>Tamamlanma Tarihi</dt><dd>{formatTimestamp(currentRecord.completed_at)}</dd></div>
                  )}
                  <div className="record-detail-wide">
                    <dt>Genel Not</dt>
                    <dd className="record-note">{currentRecord.notes || "Not eklenmemiş."}</dd>
                  </div>
                </dl>
              </section>
            </div>

            <PhotoManager
              onChange={updateRecordFromChild}
              record={currentRecord}
              type={type}
            />
            <AttachmentManager
              recordId={currentRecord.id}
              type={type}
            />
            </>
            )}
          </div>
        )}

        {activeTab === "materials" && (
          <section className="materials-tab">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Malzeme listesi</p>
                <h3 className="h5 mb-0">Malzeme Dökümü</h3>
              </div>
              <div className="material-totals">
                <span><strong>{materials.length}</strong> satır</span>
                <span><strong>{totalQuantity}</strong> toplam adet</span>
              </div>
            </div>
            {type === "orders" && (
              <div className="material-supply-summary" aria-label="Malzeme tedarik özeti">
                <span><strong>{materials.length}</strong> Toplam kalem</span>
                <span><strong>{orderedMaterialCount}</strong> Sipariş verilen</span>
                <span><strong>{receivedMaterialCount}</strong> Teslim alınan</span>
                <span><strong>{Math.max(0, materials.length - orderedMaterialCount)}</strong> Sipariş verilmesi gereken</span>
                <span><strong>{Math.max(0, orderedMaterialCount - receivedMaterialCount)}</strong> Beklenen malzeme</span>
              </div>
            )}
            <div className="material-section-actions">
              {!materialEditing ? (
                <>
                  <button className="btn btn-sm btn-outline-primary" onClick={startMaterialEdit} type="button">
                    Düzenle
                  </button>
                  <button className="btn btn-sm btn-outline-secondary" onClick={() => setMaterialReviewOpen(true)} type="button">
                    Tamamını İncele
                  </button>
                </>
              ) : null}
            </div>

            {materialError && <div className="alert alert-danger" role="alert">{materialError}</div>}
            {loadingMaterials ? (
              <div className="inline-loading" role="status">Malzeme dökümü yükleniyor...</div>
            ) : !materialEditing ? (
              <div className="material-read-wrap">
                <table className="material-read-table">
                  <thead>
                    <tr>
                      <th>Sıra</th>
                      <th>Parça adı</th>
                      <th>Malzeme türü</th>
                      <th>Ölçü</th>
                      <th>Miktar</th>
                      {type === "orders" && (
                        <>
                          <th>Sipariş Verildi</th>
                          <th>Teslim Alındı</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {materials.map((row, index) => (
                      <tr key={row.id || `read-${index}`}>
                        <td data-label="Sıra">{index + 1}</td>
                        <td data-label="Parça adı">{row.part_name || "—"}</td>
                        <td data-label="Malzeme türü">{row.material_type || "—"}</td>
                        <td data-label="Ölçü">{row.measure || "—"}</td>
                        <td data-label="Miktar">{row.quantity}</td>
                        {type === "orders" && (
                          <>
                            <td data-label="Sipariş verildi">
                              <label className="supply-check supply-check-read">
                                <input
                                  checked={Boolean(row.is_ordered)}
                                  disabled={busy}
                                  onChange={(event) => handleSupplyStatusChange(index, "is_ordered", event.target.checked)}
                                  type="checkbox"
                                />
                                <span>Sipariş verildi</span>
                              </label>
                            </td>
                            <td data-label="Teslim alındı">
                              <label className="supply-check supply-check-read">
                                <input
                                  checked={Boolean(row.is_received)}
                                  disabled={busy || !row.is_ordered}
                                  onChange={(event) => handleSupplyStatusChange(index, "is_received", event.target.checked)}
                                  type="checkbox"
                                />
                                <span>Teslim alındı</span>
                              </label>
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {materials.length === 0 && (
                  <p className="history-empty">Henüz malzeme dökümü satırı yok.</p>
                )}
              </div>
            ) : (
              <form onSubmit={handleSaveMaterials}>
                <div className="material-grid">
                  <div className="material-grid-header">
                    <span>#</span>
                    <span>Parça Adı</span>
                    <span>Malzeme Türü</span>
                    <span>Ölçü</span>
                    <span>Adet</span>
                    <span />
                  </div>
                  {materials.map((row, index) => (
                    <div className="material-grid-row" key={row.id || `new-${index}`}>
                      <div className="material-row-order">
                        <span>{index + 1}</span>
                        <button
                          aria-label={`${index + 1}. satırı yukarı taşı`}
                          className="btn btn-sm btn-link"
                          disabled={busy || index === 0}
                          onClick={() => moveMaterial(index, -1)}
                          type="button"
                        >
                          ↑
                        </button>
                        <button
                          aria-label={`${index + 1}. satırı aşağı taşı`}
                          className="btn btn-sm btn-link"
                          disabled={busy || index === materials.length - 1}
                          onClick={() => moveMaterial(index, 1)}
                          type="button"
                        >
                          ↓
                        </button>
                      </div>
                      <input
                        aria-label={`${index + 1}. parça adı`}
                        className="form-control"
                        maxLength={200}
                        onChange={(event) => updateMaterialRow(index, "part_name", event.target.value)}
                        required
                        value={row.part_name}
                      />
                      <input
                        aria-label={`${index + 1}. malzeme türü`}
                        className="form-control"
                        maxLength={200}
                        onChange={(event) => updateMaterialRow(index, "material_type", event.target.value)}
                        value={row.material_type || ""}
                      />
                      <input
                        aria-label={`${index + 1}. ölçü`}
                        className="form-control"
                        maxLength={200}
                        onChange={(event) => updateMaterialRow(index, "measure", event.target.value)}
                        value={row.measure || ""}
                      />
                      <input
                        aria-label={`${index + 1}. adet`}
                        className="form-control"
                        min="1"
                        onChange={(event) => updateMaterialRow(index, "quantity", event.target.value)}
                        required
                        step="1"
                        type="number"
                        value={row.quantity}
                      />
                      <button
                        aria-label={`${index + 1}. satırı sil`}
                        className="btn btn-sm btn-outline-danger"
                        disabled={busy}
                        onClick={() => removeMaterialRow(row, index)}
                        type="button"
                      >
                        Sil
                      </button>
                    </div>
                  ))}
                </div>
                {materials.length === 0 && (
                  <p className="history-empty">Henüz malzeme dökümü satırı yok.</p>
                )}
                <div className="record-form-actions">
                  <button className="btn btn-outline-secondary" disabled={busy} onClick={addMaterialRow} type="button">
                    Satır ekle
                  </button>
                  <button className="btn btn-outline-secondary" disabled={busy} onClick={cancelMaterialEdit} type="button">
                    Vazgeç
                  </button>
                  <button className="btn btn-primary" disabled={busy} type="submit">
                    {busy ? "Kaydediliyor..." : "Malzeme dökümünü kaydet"}
                  </button>
                </div>
              </form>
            )}
          </section>
        )}

        {activeTab === "production" && (
          <section className="production-tab">
            <div className="production-status-card">
              <div>
                <p className="eyebrow">Mevcut üretim durumu</p>
                <strong>{currentRecord.is_archived ? "ARŞİV" : (currentRecord.status || "Durum belirtilmedi")}</strong>
              </div>
              {currentRecord.completed_at && (
                <div>
                  <p className="eyebrow">Tamamlanma</p>
                  <strong>{formatTimestamp(currentRecord.completed_at)}</strong>
                </div>
              )}
            </div>
            <form onSubmit={handleStatusUpdate}>
              <div className="production-status-grid">
                <label className="form-field">
                  <span>Üretim aşaması</span>
                  <select
                    className="form-select"
                    disabled={busy}
                    onChange={(event) => setProductionStatus(event.target.value)}
                    value={productionStatus}
                  >
                    {PRODUCTION_STATUSES.map((status) => (
                      <option key={status} value={status}>{status}</option>
                    ))}
                  </select>
                </label>
                <label className="form-field">
                  <span>Üretim notu <small className="text-secondary">(isteğe bağlı)</small></span>
                  <textarea
                    className="form-control"
                    disabled={busy}
                    maxLength={5000}
                    onChange={(event) => setProductionNote(event.target.value)}
                    placeholder="Bu aşamayla ilgili kısa not..."
                    rows="3"
                    value={productionNote}
                  />
                </label>
              </div>
              <div className="record-form-actions">
                <button className="btn btn-primary" disabled={busy} type="submit">
                  {busy ? "Kaydediliyor..." : "Üretim durumunu kaydet"}
                </button>
              </div>
            </form>
            <div className="production-history-inline">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">Yapılan işlemler</p>
                  <h3 className="h5 mb-0">Üretim Geçmişi</h3>
                </div>
              </div>
              <form className="production-log-form" onSubmit={handleAddLog}>
                <label className="visually-hidden" htmlFor="new-production-log-inline">Üretim notu</label>
                <textarea
                  className="form-control"
                  disabled={busy}
                  id="new-production-log-inline"
                  maxLength={5000}
                  onChange={(event) => setNewDescription(event.target.value)}
                  placeholder="Üretim sürecindeki gelişmeyi yaz..."
                  required
                  rows="2"
                  value={newDescription}
                />
                <button className="btn btn-primary" disabled={busy} type="submit">
                  {busy ? "Kaydediliyor..." : "Not ekle"}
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
                        <div className="production-log-actions">
                          <button
                            className="btn btn-sm btn-link"
                            disabled={busy}
                            onClick={() => {
                              setEditingId(log.id);
                              setEditingDescription(log.description);
                            }}
                            type="button"
                          >
                            Düzenle
                          </button>
                          <button
                            className="btn btn-sm btn-link text-danger"
                            disabled={busy}
                            onClick={() => handleSoftDeleteLog(log.id)}
                            type="button"
                          >
                            Sil
                          </button>
                        </div>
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
                            <button className="btn btn-sm btn-primary" disabled={busy} type="submit">Kaydet</button>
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
                      {log.edited_at && (
                        <small className="text-secondary d-block mt-1">
                          Düzenlendi: {formatTimestamp(log.edited_at)}
                        </small>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
        )}

        {activeTab === "history" && (
          <section className="production-history">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Kayıt geçmişi</p>
                <h3 className="h5 mb-0">Üretim Geçmişi</h3>
              </div>
            </div>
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
                      <div className="production-log-actions">
                        <button
                          className="btn btn-sm btn-link"
                          disabled={busy}
                          onClick={() => {
                            setEditingId(log.id);
                            setEditingDescription(log.description);
                          }}
                          type="button"
                        >
                          Düzenle
                        </button>
                        <button
                          className="btn btn-sm btn-link text-danger"
                          disabled={busy}
                          onClick={() => handleSoftDeleteLog(log.id)}
                          type="button"
                        >
                          Gizle
                        </button>
                      </div>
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
                          <button className="btn btn-sm btn-primary" disabled={busy} type="submit">Kaydet</button>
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
                    {log.edited_at && (
                      <small className="text-secondary d-block mt-1">
                        Düzenlendi: {formatTimestamp(log.edited_at)}
                      </small>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
        {materialReviewOpen && (
          <div
            className="lightbox-backdrop material-review-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setMaterialReviewOpen(false);
            }}
            role="presentation"
          >
            <section
              aria-modal="true"
              aria-labelledby="material-review-title"
              className="material-review-modal"
              role="dialog"
            >
              <div className="record-modal-header">
                <div>
                  <p className="eyebrow">Malzeme dökümü</p>
                  <h2 className="h4 mb-0" id="material-review-title">
                    {currentRecord[config.nameField]}
                  </h2>
                </div>
                <button
                  aria-label="Malzeme inceleme ekranını kapat"
                  className="btn-close"
                  onClick={() => setMaterialReviewOpen(false)}
                  type="button"
                />
              </div>
              <div className="material-review-scroll">
                <table className="material-read-table">
                  <thead>
                    <tr>
                      <th>Sıra</th>
                      <th>Parça adı</th>
                      <th>Malzeme türü</th>
                      <th>Ölçü</th>
                      <th>Miktar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {materials.map((row, index) => (
                      <tr key={row.id || `review-${index}`}>
                        <td>{index + 1}</td>
                        <td>{row.part_name || "—"}</td>
                        <td>{row.material_type || "—"}</td>
                        <td>{row.measure || "—"}</td>
                        <td>{row.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="record-form-actions">
                <button className="btn btn-outline-secondary" onClick={() => setMaterialReviewOpen(false)} type="button">
                  Kapat
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    setMaterialReviewOpen(false);
                    setActiveTab("materials");
                    startMaterialEdit();
                  }}
                  type="button"
                >
                  Düzenle
                </button>
              </div>
            </section>
          </div>
        )}
      </section>
      <PrintOrder
        materials={materials}
        record={currentRecord}
        type={type}
      />
    </div>
  );
}
