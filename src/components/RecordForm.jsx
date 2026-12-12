import { useEffect, useState } from "react";
import {
  getPhotoUrls,
  loadMaterials,
  PRODUCTION_STATUSES,
  RECORD_TYPES,
} from "../data/records";
import { getTodayInIstanbul } from "../utils/dates";
import { compressImage } from "../utils/image";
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

function getInitialValues(type, record) {
  const { nameField } = RECORD_TYPES[type];
  const pallet = parsePalletInfo(record?.pallet_info);
  const packageInfo = parsePackageInfo(record?.package_size);
  return {
    customer: record?.customer ?? "",
    name: record?.[nameField] ?? "",
    quantity: record?.quantity ?? 1,
    color_ral: record?.color_ral ?? "",
    order_date:
      type === "orders" && !record
        ? getTodayInIstanbul()
        : record?.order_date ?? "",
    due_date: record?.due_date ?? "",
    notes: record?.notes ?? "",
    package_size: record?.package_size ?? "",
    package_measure: packageInfo.package_size,
    package_capacity: packageInfo.package_capacity,
    cover_type: packageInfo.cover_type,
    wave_quality: packageInfo.wave_quality,
    pallet_info: record?.pallet_info ?? "",
    pallet_size: pallet.pallet_size,
    pallet_capacity: pallet.pallet_capacity,
    status: record?.status ?? PRODUCTION_STATUSES[0],
  };
}

export default function RecordForm({ type, record, reprocess, onClose, onSave }) {
  const config = RECORD_TYPES[type];
  const [values, setValues] = useState(() => getInitialValues(type, record));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [initialValues] = useState(() =>
    JSON.stringify(getInitialValues(type, record))
  );
  const [materials, setMaterials] = useState([]);
  const [photoFiles, setPhotoFiles] = useState([null, null, null]);
  const [photoPreviews, setPhotoPreviews] = useState([null, null, null]);
  const [retainedPhotoPaths, setRetainedPhotoPaths] = useState(
    reprocess
      ? [1, 2, 3].map((slot) => record?.[`photo_${slot}_path`] || null)
      : [null, null, null]
  );
  const [mainPhotoSlot, setMainPhotoSlot] = useState(record?.main_photo_slot || 1);
  const dirty = JSON.stringify(values) !== initialValues;

  useEffect(() => {
    const sourceType =
      reprocess && record?.source_sample_id ? "samples" : type;
    const sourceId =
      reprocess
        ? (sourceType === "orders" ? record?.source_order_id : record?.source_sample_id)
        : record?.id;
    if (!sourceId) return;
    let active = true;
    loadMaterials(sourceType, sourceId)
      .then((rows) => {
        if (active) setMaterials(rows);
      })
      .catch(() => {
        if (active) setMaterials([]);
      });

    if (reprocess) {
      const paths = [1, 2, 3]
        .map((slot) => record[`photo_${slot}_path`])
        .filter(Boolean);
      if (paths.length) {
        getPhotoUrls(paths).then((urls) => {
          if (!active) return;
          setPhotoPreviews([1, 2, 3].map((slot) => {
            const path = record[`photo_${slot}_path`];
            return path ? urls[path] || null : null;
          }));
        });
      }
    }
    return () => { active = false; };
  }, [record, reprocess, type]);

  useEffect(() => {
    function handleBeforeUnload(event) {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirty]);

  function updateField(event) {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
  }

  async function handlePhotoSelect(slot, event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    try {
      const optimized = await compressImage(file);
      const preview = URL.createObjectURL(optimized);
      setPhotoFiles((current) => current.map((item, index) => index === slot - 1 ? optimized : item));
      setPhotoPreviews((current) => current.map((item, index) => index === slot - 1 ? preview : item));
      setRetainedPhotoPaths((current) => current.map((item, index) => index === slot - 1 ? null : item));
      if (photoFiles.every((item) => !item)) setMainPhotoSlot(slot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fotoğraf işlenemedi.");
    }
  }

  function removePhoto(slot) {
    setPhotoFiles((current) => current.map((item, index) => index === slot - 1 ? null : item));
    setPhotoPreviews((current) => current.map((item, index) => index === slot - 1 ? null : item));
    setRetainedPhotoPaths((current) => current.map((item, index) => index === slot - 1 ? null : item));
  }

  function addMaterialRow() {
    setMaterials((current) => [
      ...current,
      { id: null, part_name: "", material_type: "", measure: "", quantity: 1 },
    ]);
  }

  function updateMaterialRow(index, field, value) {
    setMaterials((current) =>
      current.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: value } : row)
    );
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    const quantity = Number(values.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      setError("Adet en az 1 olan tam sayı olmalı.");
      return;
    }
    if (Boolean(values.pallet_size) !== Boolean(values.pallet_capacity)) {
      setError("Palet tipi ve 1 palete kaç adet girildiğinde ikisi birlikte doldurulmalı.");
      return;
    }
    if (
      values.pallet_capacity &&
      (!Number.isInteger(Number(values.pallet_capacity)) ||
        Number(values.pallet_capacity) < 1)
    ) {
      setError("1 palete kaç adet alanına pozitif tam sayı girin.");
      return;
    }
    if (
      values.package_capacity &&
      (!Number.isInteger(Number(values.package_capacity)) ||
        Number(values.package_capacity) < 1)
    ) {
      setError("Koli içi adet alanına pozitif tam sayı girin.");
      return;
    }

    const payload = {
      customer: values.customer,
      [config.nameField]: values.name,
      quantity,
      color_ral: values.color_ral,
      due_date: values.due_date,
      notes: values.notes,
      status: values.status,
      package_size: formatPackageInfo(
        values.package_measure,
        values.package_capacity,
        values.cover_type,
        values.wave_quality
      ),
      pallet_info: formatPalletInfo(
        values.pallet_size,
        values.pallet_capacity,
        quantity
      ),
    };
    if (reprocess) {
      payload.status = "Bekliyor";
      payload._resetSupplyStatus = true;
      payload.source_order_id = type === "orders" ? record.source_order_id : null;
      payload.source_sample_id = record.source_sample_id || (type === "samples" ? record.id : null);
      payload.is_completed = false;
      payload.is_archived = false;
      payload.photo_1_path = retainedPhotoPaths[0];
      payload.photo_2_path = retainedPhotoPaths[1];
      payload.photo_3_path = retainedPhotoPaths[2];
      payload.main_photo_slot = record.main_photo_slot;
    }
    if (type === "orders") {
      payload.order_date = values.order_date;
    }
    payload._materials = materials;
    payload._photos = photoFiles;
    payload.main_photo_slot = mainPhotoSlot;

    setSaving(true);
    const result = await onSave(type, record?.id, payload);
    setSaving(false);

    if (result.ok) {
      onClose();
    } else {
      setError(result.message);
    }
  }

  return (
    <div
      className="record-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
      role="presentation"
    >
      <section
        aria-labelledby="record-form-title"
        aria-modal="true"
        className="record-modal record-form-modal"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="record-modal-header">
          <div>
            <p className="eyebrow">{config.label} kaydı</p>
            <h2 className="h4 mb-0" id="record-form-title">
              {reprocess
                ? "Tekrar işleme al - yeni kayıt"
                : record
                  ? "Kaydı düzenle"
                  : `Yeni ${config.label.toLocaleLowerCase("tr-TR")} ekle`}
            </h2>
          </div>
          <button
            aria-label="Formu kapat"
            className="btn-close"
            disabled={saving}
            onClick={onClose}
            type="button"
          />
        </div>

        <fieldset className="record-form-section record-form-materials">
          <legend>Malzeme ihtiyaç tablosu</legend>
          {materials.map((row, index) => (
            <div className="record-material-row" key={row.id || `new-${index}`}>
              <input
                aria-label="Parça adı"
                className="form-control"
                onChange={(event) => updateMaterialRow(index, "part_name", event.target.value)}
                placeholder="Parça adı"
                value={row.part_name}
              />
              <input
                aria-label="Malzeme türü"
                className="form-control"
                onChange={(event) => updateMaterialRow(index, "material_type", event.target.value)}
                placeholder="Malzeme türü"
                value={row.material_type || ""}
              />
              <input
                aria-label="Ölçü"
                className="form-control"
                onChange={(event) => updateMaterialRow(index, "measure", event.target.value)}
                placeholder="Ölçü"
                value={row.measure || ""}
              />
              <input
                aria-label="Miktar"
                className="form-control"
                min="1"
                onChange={(event) => updateMaterialRow(index, "quantity", event.target.value)}
                type="number"
                value={row.quantity}
              />
              <button
                aria-label="Malzeme satırını kaldır"
                className="btn btn-outline-danger"
                onClick={() => setMaterials((current) => current.filter((_, rowIndex) => rowIndex !== index))}
                type="button"
              >
                Sil
              </button>
              {type === "orders" && (
                <label className="customer-supply-check">
                  <input
                    checked={Boolean(row.is_customer_supplied)}
                    onChange={(event) => {
                      if (!reprocess && !event.target.checked && row.is_received && !row.is_ordered) {
                        setError("Müşteri tedarikini kaldırmadan önce teslim alındı işaretini kaldırın.");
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
          <button className="btn btn-sm btn-outline-secondary" onClick={addMaterialRow} type="button">
            + Malzeme satırı ekle
          </button>
        </fieldset>

        <fieldset className="record-form-section record-form-photos">
          <legend>Ürün fotoğrafları (en fazla 3)</legend>
          <div className="record-form-photo-grid">
            {[1, 2, 3].map((slot) => (
              <div className="record-form-photo-slot" key={slot}>
                {photoPreviews[slot - 1] ? (
                  <img alt={`Fotoğraf ${slot} önizleme`} src={photoPreviews[slot - 1]} />
                ) : (
                  <label className="record-form-photo-empty">
                    <span>Fotoğraf {slot} seç</span>
                    <input
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(event) => handlePhotoSelect(slot, event)}
                      type="file"
                    />
                  </label>
                )}
                {photoPreviews[slot - 1] && (
                  <div className="record-form-photo-actions">
                    <button
                      className={`btn btn-sm ${mainPhotoSlot === slot ? "btn-primary" : "btn-outline-primary"}`}
                      onClick={() => setMainPhotoSlot(slot)}
                      type="button"
                    >
                      {mainPhotoSlot === slot ? "Ana fotoğraf" : "Ana yap"}
                    </button>
                    <button className="btn btn-sm btn-outline-danger" onClick={() => removePhoto(slot)} type="button">
                      Kaldır
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </fieldset>

        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="record-form-grid">
            <label className="form-field">
              <span>Müşteri</span>
              <input
                autoComplete="organization"
                className="form-control"
                maxLength={200}
                name="customer"
                onChange={updateField}
                required
                value={values.customer}
              />
            </label>

            <label className="form-field">
              <span>{config.nameLabel}</span>
              <input
                className="form-control"
                maxLength={200}
                name="name"
                onChange={updateField}
                required
                value={values.name}
              />
            </label>

            <label className="form-field">
              <span>Adet</span>
              <input
                className="form-control"
                min="1"
                name="quantity"
                onChange={updateField}
                required
                step="1"
                type="number"
                value={values.quantity}
              />
            </label>

            <label className="form-field">
              <span>Renk / RAL</span>
              <input
                className="form-control"
                maxLength={100}
                name="color_ral"
                onChange={updateField}
                value={values.color_ral}
              />
            </label>

            {type === "orders" && (
              <label className="form-field">
                <span>Sipariş tarihi</span>
                <input
                  className="form-control"
                  name="order_date"
                  onChange={updateField}
                  type="date"
                  value={values.order_date}
                />
              </label>
            )}

            <label className="form-field">
              <span>Termin tarihi</span>
              <input
                className="form-control"
                name="due_date"
                onChange={updateField}
                type="date"
                value={values.due_date}
              />
            </label>

            <fieldset className="form-field package-config form-field-wide">
              <legend>Koli Bilgileri <small className="text-secondary">(isteğe bağlı)</small></legend>
              <div className="package-config-grid">
                <label>
                  <span>Koli Ölçüsü</span>
                  <input
                    className="form-control"
                    maxLength={200}
                    name="package_measure"
                    onChange={updateField}
                    placeholder="120 x 80 x 45 cm"
                    value={values.package_measure}
                  />
                </label>
                <label>
                  <span>Koli içi adet</span>
                  <input
                    className="form-control"
                    min="1"
                    name="package_capacity"
                    onChange={updateField}
                    placeholder="Örn. 20"
                    step="1"
                    type="number"
                    value={values.package_capacity}
                  />
                </label>
                <label>
                  <span>Kapak</span>
                  <select
                    className="form-select"
                    name="cover_type"
                    onChange={updateField}
                    value={values.cover_type}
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
                    name="wave_quality"
                    onChange={updateField}
                    value={values.wave_quality}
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
              <legend>Palet Bilgisi <small className="text-secondary">(isteğe bağlı)</small></legend>
              <div className="pallet-config-grid">
                <label>
                  <span>Palet tipi</span>
                  <select
                    className="form-select"
                    name="pallet_size"
                    onChange={updateField}
                    value={values.pallet_size}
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
                    name="pallet_capacity"
                    onChange={updateField}
                    placeholder="Örn. 25"
                    step="1"
                    type="number"
                    value={values.pallet_capacity}
                  />
                </label>
                <div className="pallet-total">
                  <span>Gerekli toplam palet</span>
                  <strong>
                    {getRequiredPalletCount(values.quantity, values.pallet_capacity) ?? "—"}
                  </strong>
                </div>
              </div>
            </fieldset>

            <label className="form-field form-field-wide">
              <span>Genel not</span>
              <textarea
                className="form-control"
                maxLength={5000}
                name="notes"
                onChange={updateField}
                rows="4"
                value={values.notes}
              />
            </label>
          </div>

          <div className="record-form-actions">
            <button
              className="btn btn-outline-secondary"
              disabled={saving}
              onClick={onClose}
              type="button"
            >
              Vazgeç
            </button>
            <button className="btn btn-primary" disabled={saving} type="submit">
              {saving ? "Kaydediliyor..." : record ? "Değişiklikleri kaydet" : "Kaydı oluştur"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
