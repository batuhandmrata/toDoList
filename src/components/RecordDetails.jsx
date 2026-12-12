import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  addOrderShipment,
  createProductionLog,
  deleteMaterialRow,
  getPhotoUrls,
  loadMaterials,
  loadProductionLogs,
  PRODUCTION_STATUSES,
  SAMPLE_STATUSES,
  RECORD_TYPES,
  saveMaterialRows,
  softDeleteOrderShipment,
  softDeleteProductionLog,
  updateOrderStageQuantities,
  updateOrderShipment,
  updateProductionLog,
  updateRecordStatus,
  updateMaterialSupplyStatus,
  updateRecord,
} from "../data/records";
import { formatDate, formatTimestamp, getTodayInIstanbul } from "../utils/dates";
import {
  calculateRemainingToShip,
  calculateTotalShippedFromLogs,
  formatCount,
  getStatusTone,
  validateNewShipment,
  validateStageQuantities,
} from "../utils/production";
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

export default function RecordDetails({
  type,
  record,
  userId,
  onClose,
  onRecordChange,
  onReprocess,
  onConvertToOrder,
}) {
  const config = RECORD_TYPES[type];
  const [activeTab, setActiveTab] = useState("info");
  const [currentRecord, setCurrentRecord] = useState(record);
  const [logs, setLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [logError, setLogError] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editingDescription, setEditingDescription] = useState("");
  const [productionStatus, setProductionStatus] = useState(
    record.status || "Bekliyor"
  );
  const [producedQty, setProducedQty] = useState(String(record.produced_qty ?? 0));
  const [paintedQty, setPaintedQty] = useState(String(record.painted_qty ?? 0));
  const [readyToShipQty, setReadyToShipQty] = useState(String(record.ready_to_ship_qty ?? 0));
  const [shipmentDate, setShipmentDate] = useState(() => getTodayInIstanbul());
  const [shipmentQty, setShipmentQty] = useState("");
  const [shipmentNote, setShipmentNote] = useState("");
  const [editingShipmentId, setEditingShipmentId] = useState(null);
  const [productionNote, setProductionNote] = useState("");
  const [materials, setMaterials] = useState([]);
  const [loadingMaterials, setLoadingMaterials] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printPhotoUrls, setPrintPhotoUrls] = useState({});
  const [printError, setPrintError] = useState("");
  const [materialError, setMaterialError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [materialEditing, setMaterialEditing] = useState(false);
  const [materialReviewOpen, setMaterialReviewOpen] = useState(false);
  const [materialSnapshot, setMaterialSnapshot] = useState([]);
  const [editMode, setEditMode] = useState(false);
  const [editValues, setEditValues] = useState({});
  const lock = useRef(false);
  const shipmentFormRef = useRef(null);

  useEffect(() => {
    setCurrentRecord(record);
    setProductionStatus(record.status || "Bekliyor");
    setProducedQty(String(record.produced_qty ?? 0));
    setPaintedQty(String(record.painted_qty ?? 0));
    setReadyToShipQty(String(record.ready_to_ship_qty ?? 0));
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
    setLogsLoaded(false);
    setLogError("");
    loadProductionLogs(type, record.id)
      .then((result) => {
        if (active) {
          setLogs(result);
          setLogsLoaded(true);
        }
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
      setLogsLoaded(true);
    } catch (error) {
      setLogsLoaded(false);
      throw new Error(`Üretim geçmişi yenilenemedi: ${error instanceof Error ? error.message : "Bilinmeyen hata"}`);
    } finally {
      setLoadingLogs(false);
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
      const updated = await updateRecordStatus(
        type,
        record.id,
        productionStatus
      );
      updateRecordFromChild(updated);
      setProductionStatus(updated.status);
      setNotice(
        type === "orders" && updated.status === "Sevk Edildi"
          ? "Sipariş 'Sevk Edildi' (tamamlandı) olarak güncellendi."
          : `Üretim durumu '${updated.status}' olarak güncellendi.`
      );
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Üretim durumu güncellenemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleSaveQuantities(event) {
    event.preventDefault();
    if (type !== "orders" || lock.current) return;
    const validation = validateStageQuantities({
      orderQty: currentRecord.quantity,
      producedQty,
      paintedQty,
      readyToShipQty,
      shippedQty,
    });
    if (!validation.ok) {
      setLogError(validation.error);
      return;
    }

    lock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      const updated = await updateOrderStageQuantities(record.id, validation.values);
      updateRecordFromChild(updated);
      setProducedQty(String(updated.produced_qty ?? 0));
      setPaintedQty(String(updated.painted_qty ?? 0));
      setReadyToShipQty(String(updated.ready_to_ship_qty ?? 0));
      setNotice("Aşama adetleri kaydedildi.");
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Aşama adetleri güncellenemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleAddShipment(event) {
    event.preventDefault();
    if (type !== "orders" || lock.current) return;
    const validation = validateNewShipment({
      orderQty: currentRecord.quantity,
      readyToShipQty: currentRecord.ready_to_ship_qty ?? 0,
      totalShippedQty: shippedQty - (editingShipment?.shipped_qty || 0),
      shipmentQty,
    });
    if (!validation.ok) {
      setLogError(validation.error);
      return;
    }

    lock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      const shipment = {
        shippedQty: validation.shipmentQty,
        shippedAt: shipmentDate,
        note: shipmentNote,
      };
      const order = editingShipmentId
        ? await updateOrderShipment(editingShipmentId, shipment)
        : (await addOrderShipment(record.id, shipment)).order;
      updateRecordFromChild(order);
      setShipmentQty("");
      setShipmentNote("");
      setEditingShipmentId(null);
      setNotice("Sevkiyat kaydedildi.");
      await refreshLogs();
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Sevkiyat kaydedilemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleSoftDeleteShipment(logId) {
    if (type !== "orders" || lock.current) return;
    if (!window.confirm("Bu sevkiyat kaydını silmek istiyor musunuz? Toplam sevk edilen miktar yeniden hesaplanacaktır.")) {
      return;
    }
    lock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      const updatedOrder = await softDeleteOrderShipment(logId);
      updateRecordFromChild(updatedOrder);
      if (editingShipmentId === logId) {
        setEditingShipmentId(null);
        setShipmentQty("");
        setShipmentNote("");
      }
      setNotice("Sevkiyat kaydı silindi ve toplam sevk miktarı güncellendi.");
      await refreshLogs();
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Sevkiyat kaydı silinemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleAddNote(event) {
    event.preventDefault();
    if (lock.current) return;
    const text = productionNote.trim();
    if (!text) {
      setLogError("Üretim notu boş olamaz.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      await createProductionLog(type, record.id, text, userId);
      setProductionNote("");
      setNotice("Üretim notu eklendi.");
      await refreshLogs();
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Üretim notu kaydedilemedi.");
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
      setNotice("Üretim notu güncellendi.");
      await refreshLogs();
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Üretim notu güncellenemedi.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleSoftDeleteLog(logId) {
    if (lock.current) return;
    if (!window.confirm("Bu üretim notunu gizlemek istiyor musunuz?")) return;
    lock.current = true;
    setBusy(true);
    setLogError("");
    setNotice("");
    try {
      await softDeleteProductionLog(logId, userId);
      setNotice("Üretim notu gizlendi.");
      await refreshLogs();
    } catch (error) {
      setLogError(error instanceof Error ? error.message : "Üretim notu silinemedi.");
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
    if (field === "is_customer_supplied" && !checked && row.is_received && !row.is_ordered) {
      setMaterialError("Müşteri tedarikini kaldırmadan önce teslim alındı işaretini kaldırın.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setMaterialError("");
    setNotice("");

    const nextOrdered = field === "is_ordered" ? checked : Boolean(row.is_ordered);
    const nextReceived = field === "is_received"
      ? checked
      : field === "is_ordered" && !checked
        ? false
        : Boolean(row.is_received);

    setMaterials((current) =>
      current.map((item, rowIndex) =>
        rowIndex === index
          ? {
              ...item,
              is_ordered: nextOrdered,
              is_received: nextReceived,
              is_customer_supplied: field === "is_customer_supplied" ? checked : Boolean(row.is_customer_supplied),
            }
          : item
      )
    );

    try {
      await updateMaterialSupplyStatus(type, row.id, field, checked);
      setNotice(field === "is_customer_supplied"
        ? checked ? "Malzeme müşteri tedariki olarak işaretlendi." : "Müşteri tedariki işareti kaldırıldı."
        : field === "is_ordered"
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
                is_customer_supplied: Boolean(row.is_customer_supplied),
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

  async function printRecord() {
    if (lock.current || printing || loadingMaterials) return;
    lock.current = true;
    setBusy(true);
    setPrinting(true);
    setPrintError("");
    try {
      const paths = [1, 2, 3]
        .map((slot) => currentRecord[`photo_${slot}_path`])
        .filter(Boolean);
      const [rows, photoUrls] = await Promise.all([
        materialEditing ? Promise.resolve(materials) : loadMaterials(type, record.id),
        getPhotoUrls(paths),
      ]);
      if (paths.some((path) => !photoUrls[path])) {
        throw new Error("Yazdırma için ürün fotoğrafları yüklenemedi.");
      }
      await Promise.all(paths.map((path) => new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = resolve;
        image.onerror = () => reject(new Error("Yazdırma için ürün fotoğrafları yüklenemedi."));
        image.src = photoUrls[path];
      })));
      flushSync(() => {
        setMaterials(rows);
        setPrintPhotoUrls(photoUrls);
      });
      window.print();
    } catch (error) {
      setPrintError(`Yazdırma hazırlanamadı: ${error instanceof Error ? error.message : "Gerekli bilgiler yüklenemedi."}`);
    } finally {
      lock.current = false;
      setBusy(false);
      setPrinting(false);
    }
  }

  const currentStatus = currentRecord.status || "Bekliyor";
  const shippedQty = calculateTotalShippedFromLogs(logs);
  const remainingToShip = calculateRemainingToShip(currentRecord.quantity, shippedQty);
  const noteLogs = logs.filter((log) => log.action_type !== "shipment");
  const shipmentLogs = [...logs.filter((log) => log.action_type === "shipment")].sort(
    (left, right) => {
      const dateCmp = String(right.shipped_at || "").localeCompare(String(left.shipped_at || ""));
      if (dateCmp !== 0) return dateCmp;
      return String(right.created_at || "").localeCompare(String(left.created_at || ""));
    }
  );
  const editingShipment = shipmentLogs.find((log) => log.id === editingShipmentId);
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
              <button className="btn btn-sm btn-primary" disabled={busy} onClick={startEdit} type="button">
                Düzenle
              </button>
            )}
            {type === "samples" && !currentRecord.is_archived && (
              <button
                className="btn btn-sm btn-primary"
                disabled={busy}
                onClick={() => onConvertToOrder?.(currentRecord)}
                type="button"
              >
                Sipariş Olarak İşleme Al
              </button>
            )}
            {currentRecord.is_archived && (
              <button
                className="btn btn-sm btn-primary"
                disabled={busy}
                onClick={() => onReprocess?.(type, currentRecord)}
                type="button"
              >
                Tekrar İşleme Al
              </button>
            )}
            <button className="btn btn-sm btn-outline-secondary" disabled={busy || printing || loadingMaterials} onClick={printRecord} type="button">
              {printing ? "Yazdırma hazırlanıyor..." : "PDF / Yazdır"}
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
        {printError && <div className="alert alert-danger" role="alert">{printError}</div>}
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
                  {currentRecord.is_completed && currentRecord.completed_at && (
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
            </div>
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
                          <th className="customer-supply-column">Müşteri Tedariki</th>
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
                                  disabled={busy || row.is_customer_supplied}
                                  onChange={(event) => handleSupplyStatusChange(index, "is_ordered", event.target.checked)}
                                  type="checkbox"
                                />
                                <span>Sipariş verildi</span>
                              </label>
                            </td>
                            <td className="customer-supply-column" data-label="Müşteri tedariki">
                              <label className="supply-check supply-check-read">
                                <input
                                  checked={Boolean(row.is_customer_supplied)}
                                  disabled={busy}
                                  onChange={(event) => handleSupplyStatusChange(index, "is_customer_supplied", event.target.checked)}
                                  type="checkbox"
                                />
                                <span>Müşteri tedarik edecek</span>
                              </label>
                            </td>
                            <td data-label="Teslim alındı">
                              <label className="supply-check supply-check-read">
                                <input
                                  checked={Boolean(row.is_received)}
                                  disabled={busy || (!row.is_ordered && !row.is_customer_supplied)}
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
                      {type === "orders" && (
                        <label className="customer-supply-check">
                          <input
                            checked={Boolean(row.is_customer_supplied)}
                            disabled={busy}
                            onChange={(event) => {
                              if (!event.target.checked && row.is_received && !row.is_ordered) {
                                setMaterialError("Müşteri tedarikini kaldırmadan önce teslim alındı işaretini kaldırın.");
                                return;
                              }
                              updateMaterialRow(index, "is_customer_supplied", event.target.checked);
                            }}
                            type="checkbox"
                          />
                          Müşteri tedarik edecek
                        </label>
                      )}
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
            {/* 1. Genel durum seçimi */}
            <div className="production-section-card">
              <div className="production-status-card">
                <div>
                  <p className="eyebrow">Mevcut durum</p>
                  <div className="d-flex flex-wrap align-items-center gap-2">
                    <span className={`status-badge status-tone-${currentRecord.is_archived ? "archive" : getStatusTone(currentStatus)}`}>
                      {currentRecord.is_archived ? "ARŞİV" : currentStatus}
                    </span>
                    {currentRecord.is_completed && !currentRecord.is_archived && (
                      <span className="flag-badge flag-badge-complete">Tamamlandı</span>
                    )}
                  </div>
                </div>
                {currentRecord.completed_at && (
                  <div>
                    <p className="eyebrow">Tamamlanma</p>
                    <strong>{formatTimestamp(currentRecord.completed_at)}</strong>
                  </div>
                )}
              </div>

              <form className="production-status-simple-form" onSubmit={handleStatusUpdate}>
                <label className="form-field">
                  <span>Genel durum</span>
                  <select
                    className="form-select"
                    disabled={busy}
                    onChange={(event) => setProductionStatus(event.target.value)}
                    value={productionStatus}
                  >
                    {(type === "orders" ? PRODUCTION_STATUSES : SAMPLE_STATUSES).map((status) => (
                      <option key={status} value={status}>{status}</option>
                    ))}
                  </select>
                </label>
                <button className="btn btn-primary" disabled={busy} type="submit">
                  {busy ? "Kaydediliyor..." : "Durumu Kaydet"}
                </button>
              </form>
            </div>

            {type === "orders" && (
              <>
                {/* 2. Sipariş miktarı ve aşama adetleri */}
                <div className="production-section-card">
                  <div className="section-heading mb-3">
                    <div>
                      <p className="eyebrow">Adet takibi</p>
                      <h3 className="h6 mb-0">Sipariş Miktarı ve Aşama Adetleri</h3>
                    </div>
                    <span className="production-order-total-pill">
                      Sipariş: <strong>{formatCount(currentRecord.quantity)}</strong> adet
                    </span>
                  </div>

                  <form onSubmit={handleSaveQuantities}>
                    <div className="stage-qty-grid">
                      <label className="form-field">
                        <span>Üretildi</span>
                        <input
                          className="form-control"
                          disabled={busy}
                          min="0"
                          max={currentRecord.quantity}
                          onChange={(event) => setProducedQty(event.target.value)}
                          required
                          step="1"
                          type="number"
                          value={producedQty}
                        />
                      </label>
                      <label className="form-field">
                        <span>Boyandı</span>
                        <input
                          className="form-control"
                          disabled={busy}
                          min="0"
                          max={producedQty || currentRecord.quantity}
                          onChange={(event) => setPaintedQty(event.target.value)}
                          required
                          step="1"
                          type="number"
                          value={paintedQty}
                        />
                      </label>
                      <label className="form-field">
                        <span>Sevke hazır</span>
                        <input
                          className="form-control"
                          disabled={busy}
                          min={shippedQty}
                          max={paintedQty}
                          onChange={(event) => setReadyToShipQty(event.target.value)}
                          required
                          step="1"
                          type="number"
                          value={readyToShipQty}
                        />
                      </label>
                    </div>
                    <div className="record-form-actions mt-3">
                      <button className="btn btn-primary" disabled={busy || loadingLogs || !logsLoaded} type="submit">
                        {busy ? "Kaydediliyor..." : "Adetleri Kaydet"}
                      </button>
                    </div>
                  </form>
                </div>

                {/* 3. Sevk edilen / sevk edilmesi gereken özeti ve yeni sevkiyat girişi */}
                <div className="production-section-card">
                  <div className="section-heading mb-3">
                    <div>
                      <p className="eyebrow">Sevkiyat özeti</p>
                      <h3 className="h6 mb-0">Sevk Edilen ve Kalan Miktar</h3>
                    </div>
                  </div>

                  <div className="shipment-summary-grid">
                    <div className="shipment-summary-box">
                      <span>Sipariş</span>
                      <strong>{formatCount(currentRecord.quantity)}</strong>
                    </div>
                    <div className="shipment-summary-box">
                      <span>Üretildi</span>
                      <strong>{formatCount(currentRecord.produced_qty ?? 0)}</strong>
                    </div>
                    <div className="shipment-summary-box">
                      <span>Boyandı</span>
                      <strong>{formatCount(currentRecord.painted_qty ?? 0)}</strong>
                    </div>
                    <div className="shipment-summary-box">
                      <span>Sevke hazır</span>
                      <strong>{formatCount(currentRecord.ready_to_ship_qty ?? 0)}</strong>
                    </div>
                    <div className="shipment-summary-box is-shipped">
                      <span>Sevk edilen</span>
                      <strong>{logsLoaded ? formatCount(shippedQty) : "—"}</strong>
                    </div>
                    <div className={`shipment-summary-box ${remainingToShip === 0 ? "is-done" : "is-remaining"}`}>
                      <span>Sevk bekleyen</span>
                      <strong>{logsLoaded ? formatCount(remainingToShip) : "—"}</strong>
                    </div>
                  </div>

                  {!loadingLogs && !logsLoaded && (
                    <div className="alert alert-warning mt-3">
                      Sevkiyat geçmişi yüklenemedi; adet işlemleri için tekrar deneyin.{" "}
                      <button className="btn btn-sm btn-outline-secondary" type="button" onClick={() => {
                        refreshLogs().catch((error) => setLogError(error.message));
                      }}>Tekrar yükle</button>
                    </div>
                  )}
                  <form className="shipment-entry-form" onSubmit={handleAddShipment} ref={shipmentFormRef}>
                    {editingShipmentId && <strong>Sevkiyat düzenleniyor</strong>}
                    <div className="shipment-entry-grid">
                      <label className="form-field">
                        <span>Sevk tarihi</span>
                        <input
                          className="form-control"
                          disabled={busy}
                          onChange={(event) => setShipmentDate(event.target.value)}
                          required
                          type="date"
                          value={shipmentDate}
                        />
                      </label>
                      <label className="form-field">
                        <span>Sevk edilen adet</span>
                        <input
                          className="form-control"
                          disabled={busy}
                          min="1"
                          onChange={(event) => setShipmentQty(event.target.value)}
                          placeholder="Örn. 400"
                          required
                          step="1"
                          type="number"
                          value={shipmentQty}
                        />
                      </label>
                      <label className="form-field shipment-note-field">
                        <span>Sevk notu <small className="text-secondary">(isteğe bağlı)</small></span>
                        <input
                          className="form-control"
                          disabled={busy}
                          maxLength={500}
                          onChange={(event) => setShipmentNote(event.target.value)}
                          placeholder="Örn. 1. parti sevk edildi"
                          type="text"
                          value={shipmentNote}
                        />
                      </label>
                    </div>
                    <div className="record-form-actions mt-3">
                      <button className="btn btn-primary" disabled={busy || loadingLogs || !logsLoaded} type="submit">
                        {busy ? "Kaydediliyor..." : editingShipmentId ? "Sevkiyatı Güncelle" : "Yeni Sevkiyat Ekle"}
                      </button>
                      {editingShipmentId && (
                        <button className="btn btn-outline-secondary" disabled={busy} type="button" onClick={() => {
                          setEditingShipmentId(null);
                          setShipmentQty("");
                          setShipmentNote("");
                          setShipmentDate(getTodayInIstanbul());
                        }}>Vazgeç</button>
                      )}
                    </div>
                  </form>
                </div>
              </>
            )}

            {/* 4. Yeni üretim notu alanı */}
            <div className="production-section-card">
              <div className="section-heading mb-2">
                <div>
                  <p className="eyebrow">Üretim notu</p>
                  <h3 className="h6 mb-0">Yeni Üretim Notu Ekle</h3>
                </div>
              </div>
              <form className="production-log-form mb-0" onSubmit={handleAddNote}>
                <label className="visually-hidden" htmlFor="new-production-note">
                  Yeni üretim notu
                </label>
                <textarea
                  className="form-control"
                  disabled={busy}
                  id="new-production-note"
                  maxLength={5000}
                  onChange={(event) => setProductionNote(event.target.value)}
                  placeholder="Örn: 1.000 adet sepet kaynaklandı."
                  required
                  rows="2"
                  value={productionNote}
                />
                <button className="btn btn-primary" disabled={busy} type="submit">
                  {busy ? "Kaydediliyor..." : "Not Ekle"}
                </button>
              </form>
            </div>

            {/* 5. Üretim notları geçmişi */}
            <div className="production-history-inline">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">Kayıtlı notlar</p>
                  <h3 className="h5 mb-0">Üretim Notları Geçmişi</h3>
                </div>
              </div>
              {loadingLogs ? (
                <div className="inline-loading" role="status">Üretim notları yükleniyor...</div>
              ) : noteLogs.length === 0 ? (
                <p className="history-empty">Henüz üretim notu eklenmemiş.</p>
              ) : (
                <ol className="production-log-list">
                  {noteLogs.map((log) => (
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

            {/* 6. Sevkiyat geçmişi */}
            {type === "orders" && (
              <div className="production-history-inline">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">Sevkiyatlar</p>
                    <h3 className="h5 mb-0">Sevkiyat Geçmişi</h3>
                  </div>
                </div>
                {loadingLogs ? (
                  <div className="inline-loading" role="status">Sevkiyat geçmişi yükleniyor...</div>
                ) : shipmentLogs.length === 0 ? (
                  <p className="history-empty">Henüz sevkiyat kaydı bulunmuyor.</p>
                ) : (
                  <ol className="production-log-list">
                    {shipmentLogs.map((log) => (
                      <li className="production-log-item shipment-log-item" key={log.id}>
                        <div className="production-log-meta">
                          <div className="shipment-log-heading">
                            <strong>{formatDate(log.shipped_at || log.created_at)}</strong>
                            <span className="shipment-qty-pill">
                              +{formatCount(log.shipped_qty)} adet sevk edildi
                            </span>
                          </div>
                          <div className="production-log-actions">
                            <button
                              className="btn btn-sm btn-link"
                              disabled={busy}
                              onClick={() => {
                                setEditingShipmentId(log.id);
                                setShipmentQty(String(log.shipped_qty));
                                setShipmentDate(log.shipped_at || getTodayInIstanbul());
                                setShipmentNote(log.description || "");
                                shipmentFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                              }}
                              type="button"
                            >
                              Düzenle
                            </button>
                            <button
                              className="btn btn-sm btn-link text-danger"
                              disabled={busy}
                              onClick={() => handleSoftDeleteShipment(log.id)}
                              type="button"
                            >
                              Sil
                            </button>
                          </div>
                        </div>
                        {log.description ? (
                          <p className="mb-0 production-log-description">{log.description}</p>
                        ) : (
                          <small className="text-secondary">Sevk notu eklenmedi.</small>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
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
                      {type === "orders" && <th>Müşteri Tedariki</th>}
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
                        {type === "orders" && <td data-label="Müşteri tedariki">{row.is_customer_supplied ? "Evet" : "—"}</td>}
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
        photoUrls={printPhotoUrls}
        record={currentRecord}
        type={type}
      />
    </div>
  );
}
