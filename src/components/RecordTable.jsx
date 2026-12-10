import { useState } from "react";
import { RECORD_TYPES } from "../data/records";
import { formatDate, getDueInfo } from "../utils/dates";

function DueBadge({ record }) {
  const dueInfo = getDueInfo(record);
  if (!dueInfo) {
    return <span className="text-secondary">—</span>;
  }

  return (
    <span className={`due-badge due-badge-${dueInfo.tone}`}>
      {dueInfo.label}
    </span>
  );
}

function RecordActions({
  type,
  record,
  archivedView,
  busy,
  onDetails,
  onEdit,
  onComplete,
  onArchive,
  onRestore,
  onDelete,
}) {
  return (
    <div className="record-actions">
      <button
        className="btn btn-sm btn-outline-secondary"
        onClick={() => onDetails(type, record)}
        type="button"
      >
        Detay
      </button>
      {archivedView ? (
        <>
          <button
            className="btn btn-sm btn-outline-primary"
            disabled={busy}
            onClick={() => onRestore(type, record)}
            type="button"
          >
            Aktife al
          </button>
          <button
            className="btn btn-sm btn-outline-danger"
            disabled={busy}
            onClick={() => onDelete(type, record)}
            type="button"
          >
            Sil
          </button>
        </>
      ) : (
        <>
          <button
            className="btn btn-sm btn-outline-primary"
            onClick={() => onEdit(type, record)}
            type="button"
          >
            Düzenle
          </button>
          <button
            className="btn btn-sm btn-outline-success"
            disabled={busy}
            onClick={() => onComplete(type, record)}
            type="button"
          >
            Tamamla
          </button>
          <button
            className="btn btn-sm btn-outline-secondary"
            disabled={busy}
            onClick={() => onArchive(type, record)}
            type="button"
          >
            Arşivle
          </button>
          <button
            className="btn btn-sm btn-outline-danger"
            disabled={busy}
            onClick={() => onDelete(type, record)}
            type="button"
          >
            Sil
          </button>
        </>
      )}
    </div>
  );
}

function RecordBadges({ record }) {
  return (
    <div className="record-badges">
      <span className="status-badge">{record.status || "Durum belirtilmedi"}</span>
      {record.is_completed && <span className="flag-badge flag-badge-complete">Tamamlandı</span>}
      {record.is_archived && <span className="flag-badge">Arşivde</span>}
    </div>
  );
}

export default function RecordTable({
  items,
  archivedView,
  busy,
  onDetails,
  onEdit,
  onComplete,
  onArchive,
  onRestore,
  onDelete,
  photoUrls,
}) {
  const [preview, setPreview] = useState(null);

  if (items.length === 0) {
    return (
      <div className="empty-state">
        <span aria-hidden="true" className="empty-state-mark">—</span>
        <h2 className="h5">Gösterilecek kayıt yok</h2>
        <p className="mb-0">Arama veya filtre seçimini değiştirebilir ya da yeni kayıt ekleyebilirsin.</p>
      </div>
    );
  }

  return (
    <div className="record-list">
      <div className="table-responsive record-table-wrap">
        <table className="table align-middle record-table">
          <thead>
            <tr>
              <th>Fotoğraf</th>
              <th>Müşteri / kayıt</th>
              <th>Adet</th>
              <th>Renk / RAL</th>
              <th>Termin</th>
              <th>Durum</th>
              <th className="text-end">İşlemler</th>
            </tr>
          </thead>
          <tbody>
            {items.map(({ type, record }) => (
              <tr key={`${type}-${record.id}`}>
                <td>
                  {(() => {
                    const slot = record.main_photo_slot && [1,2,3].includes(record.main_photo_slot)
                      ? record.main_photo_slot
                      : [1,2,3].find((item) => record[`photo_${item}_path`]);
                    const path = slot ? record[`photo_${slot}_path`] : null;
                    const url = path ? photoUrls?.[path] : null;
                    return url ? (
                      <button
                        className="record-photo-button"
                        onClick={() => setPreview({
                          url,
                          title: record[RECORD_TYPES[type].nameField],
                          customer: record.customer,
                        })}
                        type="button"
                        aria-label={`${record.customer} - ${record[RECORD_TYPES[type].nameField]} fotoğrafını büyüt`}
                      >
                        <img className="record-list-photo" alt="" src={url} />
                      </button>
                    ) : (
                      <div className="record-list-photo record-list-photo-empty" aria-label="Fotoğraf yok">—</div>
                    );
                  })()}
                </td>
                <td>
                  <div className="record-primary">{record.customer}</div>
                  <div className="record-secondary">{record[RECORD_TYPES[type].nameField]}</div>
                  {archivedView && (
                    <span className="record-type-label">{RECORD_TYPES[type].label}</span>
                  )}
                </td>
                <td>{record.quantity}</td>
                <td>{record.color_ral || "—"}</td>
                <td>
                  <div>{formatDate(record.due_date)}</div>
                  <DueBadge record={record} />
                </td>
                <td><RecordBadges record={record} /></td>
                <td className="text-end">
                  <RecordActions
                    archivedView={archivedView}
                    busy={busy}
                    onArchive={onArchive}
                    onComplete={onComplete}
                    onDetails={onDetails}
                    onEdit={onEdit}
                    onDelete={onDelete}
                    onRestore={onRestore}
                    record={record}
                    type={type}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="record-cards">
        {items.map(({ type, record }) => (
          <article className="record-card" key={`${type}-${record.id}`}>
            <div className="record-card-heading">
              {(() => {
                const slot = record.main_photo_slot && [1,2,3].includes(record.main_photo_slot)
                  ? record.main_photo_slot
                  : [1,2,3].find((item) => record[`photo_${item}_path`]);
                const path = slot ? record[`photo_${slot}_path`] : null;
                const url = path ? photoUrls?.[path] : null;
                return url ? (
                  <button
                    className="record-photo-button"
                    onClick={() => setPreview({
                      url,
                      title: record[RECORD_TYPES[type].nameField],
                      customer: record.customer,
                    })}
                    type="button"
                    aria-label={`${record.customer} - ${record[RECORD_TYPES[type].nameField]} fotoğrafını büyüt`}
                  >
                    <img className="record-card-photo" alt="" src={url} />
                  </button>
                ) : (
                  <div className="record-card-photo record-card-photo-empty" aria-label="Fotoğraf yok">—</div>
                );
              })()}
              <div>
                <span className="record-type-label">{RECORD_TYPES[type].label}</span>
                <h2 className="h6 mb-1">{record[RECORD_TYPES[type].nameField]}</h2>
                <p className="record-secondary mb-0">{record.customer}</p>
              </div>
              <DueBadge record={record} />
            </div>
            <div className="record-card-details">
              <span><strong>Adet:</strong> {record.quantity}</span>
              <span><strong>Renk:</strong> {record.color_ral || "—"}</span>
              <span><strong>Termin:</strong> {formatDate(record.due_date)}</span>
            </div>
            <RecordBadges record={record} />
            <RecordActions
              archivedView={archivedView}
              busy={busy}
              onArchive={onArchive}
              onComplete={onComplete}
              onDetails={onDetails}
              onEdit={onEdit}
              onDelete={onDelete}
              onRestore={onRestore}
              record={record}
              type={type}
            />
          </article>
        ))}
      </div>
      {preview && (
        <div
          className="lightbox-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreview(null);
          }}
          role="presentation"
        >
          <section className="lightbox record-photo-lightbox" role="dialog" aria-modal="true">
            <button
              aria-label="Büyük fotoğrafı kapat"
              className="btn-close"
              onClick={() => setPreview(null)}
              type="button"
            />
            <div className="record-photo-lightbox-title">
              <strong>{preview.title}</strong>
              <span>{preview.customer}</span>
            </div>
            <img alt={`${preview.customer} - ${preview.title}`} src={preview.url} />
          </section>
        </div>
      )}
    </div>
  );
}
