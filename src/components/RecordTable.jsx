import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RECORD_TYPES } from "../data/records";
import { formatDate, getDueInfo } from "../utils/dates";
import { getStatusTone, ORDER_STAGES } from "../utils/production";

function DueBadge({ record, type }) {
  const dueInfo = getDueInfo(record, undefined, type);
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
  onComplete,
  onUncomplete,
  onArchive,
  onRestore,
  onDelete,
}) {
  const [menuPosition, setMenuPosition] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!menuPosition) return undefined;
    menuRef.current?.querySelector("button")?.focus();
    function handlePointerDown(event) {
      if (!triggerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        setMenuPosition(null);
      }
    }
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setMenuPosition(null);
        triggerRef.current?.focus();
      }
    }
    function closeMenu() {
      setMenuPosition(null);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", closeMenu, true);
    window.addEventListener("resize", closeMenu);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", closeMenu, true);
      window.removeEventListener("resize", closeMenu);
    };
  }, [menuPosition]);

  function toggleMenu() {
    if (menuPosition) {
      setMenuPosition(null);
      return;
    }
    const rect = triggerRef.current.getBoundingClientRect();
    setMenuPosition({
      right: Math.max(8, window.innerWidth - rect.right),
      ...(window.innerHeight - rect.bottom < 100
        ? { bottom: window.innerHeight - rect.top + 4 }
        : { top: rect.bottom + 4 }),
    });
  }

  return (
    <div className="record-actions" onClick={(event) => event.stopPropagation()}>
      <button
        className="btn btn-sm btn-primary"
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
        </>
      ) : (
        <>
          {record.is_completed ? (
            <button
              className="btn btn-sm btn-outline-warning"
              disabled={busy}
              onClick={() => onUncomplete(type, record)}
              type="button"
            >
              Tamamlanmadı yap
            </button>
          ) : (
            <button
              className="btn btn-sm btn-success"
              disabled={busy}
              onClick={() => onComplete(type, record)}
              type="button"
            >
              Tamamla
            </button>
          )}
        </>
      )}
      <button
        aria-controls={menuId}
        aria-expanded={Boolean(menuPosition)}
        aria-label={`${record.customer} için diğer işlemler`}
        className="btn btn-sm btn-outline-secondary record-more-button"
        disabled={busy}
        onClick={toggleMenu}
        ref={triggerRef}
        type="button"
      >
        <i aria-hidden="true" className="bi bi-three-dots" />
      </button>
      {menuPosition && createPortal(
        <div
          className="record-action-menu"
          id={menuId}
          onClick={(event) => event.stopPropagation()}
          ref={menuRef}
          style={menuPosition}
        >
          {!archivedView && (
            <button disabled={busy} onClick={() => { setMenuPosition(null); onArchive(type, record); }} type="button">
              Arşivle
            </button>
          )}
          <button className="record-action-delete" disabled={busy} onClick={() => { setMenuPosition(null); onDelete(type, record); }} type="button">
            Sil
          </button>
        </div>,
        document.body
      )}
    </div>
  );
}

function RecordBadges({ record, type }) {
  const statusLabel = record.status || "Durum belirtilmedi";
  const statusTone = record.status ? getStatusTone(record.status) : "slate";
  const stages = ORDER_STAGES.filter((stage) => (record.active_stages || []).includes(stage));

  return (
    <div className="record-badges">
      {record.is_archived ? (
        <span className="status-badge status-badge-archive">ARŞİV</span>
      ) : (
        <>
          {type === "orders" ? (
            stages.length > 0
              ? stages.map((stage) => <span className={`status-badge status-tone-${getStatusTone(stage)}`} key={stage}>{stage}</span>)
              : !record.is_completed && <span className="status-badge status-tone-amber">Aşama seçilmedi</span>
          ) : <span className={`status-badge status-tone-${statusTone}`}>{statusLabel}</span>}
          {record.is_completed && <span className="flag-badge flag-badge-complete">Tamamlandı</span>}
        </>
      )}
    </div>
  );
}

export default function RecordTable({
  items,
  archivedView,
  busy,
  onDetails,
  onComplete,
  onUncomplete,
  onArchive,
  onRestore,
  onDelete,
  photoUrls,
  attachmentCounts,
}) {
  const [preview, setPreview] = useState(null);

  function openGallery(record, type) {
    const slots = [1, 2, 3].filter((slot) => record[`photo_${slot}_path`]);
    const mainSlot = slots.includes(record.main_photo_slot)
      ? record.main_photo_slot
      : slots[0];
    const orderedSlots = mainSlot
      ? [mainSlot, ...slots.filter((slot) => slot !== mainSlot)]
      : slots;
    const photos = orderedSlots
      .map((slot) => ({
        slot,
        url: photoUrls?.[record[`photo_${slot}_path`]],
      }))
      .filter((photo) => photo.url);
    if (!photos.length) return;
    setPreview({
      photos,
      index: 0,
      title: record[RECORD_TYPES[type].nameField],
      customer: record.customer,
    });
  }

  useEffect(() => {
    if (!preview) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") setPreview(null);
      if (event.key === "ArrowRight" && preview.photos.length > 1) {
        setPreview((current) => ({
          ...current,
          index: (current.index + 1) % current.photos.length,
        }));
      }
      if (event.key === "ArrowLeft" && preview.photos.length > 1) {
        setPreview((current) => ({
          ...current,
          index: (current.index - 1 + current.photos.length) % current.photos.length,
        }));
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [preview]);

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
              <th>Sıra</th>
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
            {items.map(({ type, record }, index) => (
              <tr
                className={`${record.is_completed && !record.is_archived ? "record-row-completed " : ""}${index % 2 === 1 ? "record-row-alt" : ""}`}
                key={`${type}-${record.id}`}
                onClick={() => onDetails(type, record)}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault();
                    onDetails(type, record);
                  }
                }}
                role="button"
                tabIndex={0}
              >
                <td><span className="record-order-index">{index + 1}</span></td>
                <td onClick={(event) => event.stopPropagation()}>
                  {(() => {
                    const slot = record.main_photo_slot && [1,2,3].includes(record.main_photo_slot)
                      ? record.main_photo_slot
                      : [1,2,3].find((item) => record[`photo_${item}_path`]);
                    const path = slot ? record[`photo_${slot}_path`] : null;
                    const url = path ? photoUrls?.[path] : null;
                    return url ? (
                      <button
                        className="record-photo-button"
                        onClick={(event) => {
                          event.stopPropagation();
                          openGallery(record, type);
                        }}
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
                  {attachmentCounts?.[`${type}-${record.id}`] > 0 && (
                    <span className="record-attachment-count" title="Teknik doküman sayısı">
                      📎 {attachmentCounts[`${type}-${record.id}`]}
                    </span>
                  )}
                </td>
                <td>{record.quantity}</td>
                <td>{record.color_ral || "—"}</td>
                <td>
                  <div>{formatDate(record.due_date)}</div>
                  <DueBadge record={record} type={type} />
                </td>
                <td><RecordBadges record={record} type={type} /></td>
                <td className="text-end" onClick={(event) => event.stopPropagation()}>
                  <RecordActions
                    archivedView={archivedView}
                    busy={busy}
                    onArchive={onArchive}
                    onComplete={onComplete}
                    onUncomplete={onUncomplete}
                    onDetails={onDetails}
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
        {items.map(({ type, record }, index) => (
          <article
            className={`record-card${record.is_completed && !record.is_archived ? " is-completed" : ""}`}
            key={`${type}-${record.id}`}
            onClick={() => onDetails(type, record)}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                onDetails(type, record);
              }
            }}
            role="button"
            tabIndex={0}
          >
            <span className="record-order-index record-order-index-mobile">{index + 1}</span>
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
                    onClick={(event) => {
                      event.stopPropagation();
                      openGallery(record, type);
                    }}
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
                {attachmentCounts?.[`${type}-${record.id}`] > 0 && (
                  <span className="record-attachment-count" title="Teknik doküman sayısı">
                    📎 {attachmentCounts[`${type}-${record.id}`]}
                  </span>
                )}
                <h2 className="h6 mb-1">{record[RECORD_TYPES[type].nameField]}</h2>
                <p className="record-secondary mb-0">{record.customer}</p>
              </div>
              <DueBadge record={record} type={type} />
            </div>
            <div className="record-card-details">
              <span><strong>Adet:</strong> {record.quantity}</span>
              <span><strong>Renk:</strong> {record.color_ral || "—"}</span>
              <span><strong>Termin:</strong> {formatDate(record.due_date)}</span>
            </div>
            <RecordBadges record={record} type={type} />
            <RecordActions
              archivedView={archivedView}
              busy={busy}
              onArchive={onArchive}
              onComplete={onComplete}
              onUncomplete={onUncomplete}
              onDetails={onDetails}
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
              <div>
                <span><strong>Müşteri:</strong> {preview.customer}</span>
                <span><strong>Sipariş:</strong> {preview.title}</span>
              </div>
              <span>{preview.index + 1} / {preview.photos.length}</span>
            </div>
            <div className="record-photo-lightbox-stage">
              {preview.photos.length > 1 && (
                <button
                  aria-label="Önceki fotoğraf"
                  className="gallery-nav gallery-nav-prev"
                  onClick={() => setPreview((current) => ({
                    ...current,
                    index: (current.index - 1 + current.photos.length) % current.photos.length,
                  }))}
                  type="button"
                >
                  ‹
                </button>
              )}
              <img
                alt={`${preview.customer} - ${preview.title}`}
                src={preview.photos[preview.index].url}
              />
              {preview.photos.length > 1 && (
                <button
                  aria-label="Sonraki fotoğraf"
                  className="gallery-nav gallery-nav-next"
                  onClick={() => setPreview((current) => ({
                    ...current,
                    index: (current.index + 1) % current.photos.length,
                  }))}
                  type="button"
                >
                  ›
                </button>
              )}
            </div>
            {preview.photos.length > 1 && (
              <div className="record-photo-thumbnails">
                {preview.photos.map((photo, index) => (
                  <button
                    className={index === preview.index ? "is-active" : ""}
                    key={`${photo.slot}-${photo.url}`}
                    onClick={() => setPreview((current) => ({ ...current, index }))}
                    type="button"
                  >
                    <img alt={`Fotoğraf ${index + 1}`} src={photo.url} />
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
