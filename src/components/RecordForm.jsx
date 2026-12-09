import { useEffect, useState } from "react";
import { PRODUCTION_STATUSES, RECORD_TYPES } from "../data/records";
import { getTodayInIstanbul } from "../utils/dates";

function getInitialValues(type, record) {
  const { nameField } = RECORD_TYPES[type];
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
    pallet_info: record?.pallet_info ?? "",
    status: record?.status ?? PRODUCTION_STATUSES[0],
  };
}

export default function RecordForm({ type, record, onClose, onSave }) {
  const config = RECORD_TYPES[type];
  const [values, setValues] = useState(() => getInitialValues(type, record));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [initialValues] = useState(() =>
    JSON.stringify(getInitialValues(type, record))
  );
  const dirty = JSON.stringify(values) !== initialValues;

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

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    const quantity = Number(values.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      setError("Adet en az 1 olan tam sayı olmalı.");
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
      package_size: values.package_size,
      pallet_info: values.pallet_info,
    };
    if (type === "orders") {
      payload.order_date = values.order_date;
    }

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
              {record ? "Kaydı düzenle" : `Yeni ${config.label.toLocaleLowerCase("tr-TR")} ekle`}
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

            <label className="form-field">
              <span>Üretim durumu</span>
              <select
                className="form-select"
                name="status"
                onChange={updateField}
                value={values.status}
              >
                {!PRODUCTION_STATUSES.includes(values.status) && (
                  <option value={values.status}>{values.status}</option>
                )}
                {PRODUCTION_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </label>

            <label className="form-field">
              <span>Koli Ölçüsü <small className="text-secondary">(isteğe bağlı)</small></span>
              <input
                className="form-control"
                maxLength={200}
                name="package_size"
                onChange={updateField}
                placeholder="120 x 80 x 45 cm"
                value={values.package_size}
              />
            </label>

            <label className="form-field">
              <span>Palet Bilgisi <small className="text-secondary">(isteğe bağlı)</small></span>
              <input
                className="form-control"
                maxLength={200}
                name="pallet_info"
                onChange={updateField}
                placeholder="20'li palet veya 50 adet/palet"
                value={values.pallet_info}
              />
            </label>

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
