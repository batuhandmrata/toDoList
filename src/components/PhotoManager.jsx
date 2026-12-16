import { useEffect, useMemo, useRef, useState } from "react";
import {
  getPhotoUrls,
  removeRecordPhoto,
  removeStorageObject,
  savePhotoPath,
  setMainPhoto,
  uploadRecordPhoto,
} from "../data/records";
import { compressImage } from "../utils/image";

export default function PhotoManager({ type, record, onChange, onEditingChange }) {
  const [photoUrls, setPhotoUrls] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState(null);
  const [currentRecord, setCurrentRecord] = useState(record);
  const [editing, setEditing] = useState(false);
  const lock = useRef(false);
  const paths = useMemo(
    () => [1, 2, 3].map((slot) => currentRecord[`photo_${slot}_path`]).filter(Boolean),
    [currentRecord]
  );

  useEffect(() => {
    if (!editing && !loading) setCurrentRecord(record);
  }, [record, editing, loading]);

  useEffect(() => {
    onEditingChange?.(editing || loading);
    return () => onEditingChange?.(false);
  }, [editing, loading, onEditingChange]);

  useEffect(() => {
    let active = true;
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
  }, [paths]);

  useEffect(() => {
    if (!preview) return undefined;
    function handleKey(event) {
      if (event.key === "Escape") setPreview(null);
      if (event.key === "ArrowLeft" && preview.photos.length > 1) {
        setPreview((current) => ({
          ...current,
          index: (current.index - 1 + current.photos.length) % current.photos.length,
        }));
      }
      if (event.key === "ArrowRight" && preview.photos.length > 1) {
        setPreview((current) => ({
          ...current,
          index: (current.index + 1) % current.photos.length,
        }));
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [preview]);

  function openGallery(slot) {
    const slots = [1, 2, 3].filter((item) => currentRecord[`photo_${item}_path`] && photoUrls[currentRecord[`photo_${item}_path`]]);
    const mainSlot = slots.includes(currentRecord.main_photo_slot)
      ? currentRecord.main_photo_slot
      : slots[0];
    const ordered = mainSlot
      ? [mainSlot, ...slots.filter((item) => item !== mainSlot)]
      : slots;
    const index = Math.max(0, ordered.indexOf(slot));
    setPreview({
      photos: ordered.map((item) => ({
        slot: item,
        url: photoUrls[currentRecord[`photo_${item}_path`]],
      })),
      index,
    });
  }

  async function handleFile(slot, event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || lock.current) return;

    lock.current = true;
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const optimized = await compressImage(file);
      const oldPath = currentRecord[`photo_${slot}_path`];
      const newPath = await uploadRecordPhoto(type, currentRecord.id, slot, optimized);
      await savePhotoPath(type, currentRecord.id, slot, newPath);

      const next = {
        ...currentRecord,
        [`photo_${slot}_path`]: newPath,
        updated_at: new Date().toISOString(),
      };
      if (!next.main_photo_slot) {
        next.main_photo_slot = slot;
        await setMainPhoto(type, currentRecord.id, slot);
      }
      setCurrentRecord(next);
      onChange?.(next);

      if (oldPath && oldPath !== newPath) {
        await removeStorageObject(oldPath).catch(() => null);
      }
      setNotice("Fotoğraf başarıyla yüklendi.");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Fotoğraf yüklenemedi."
      );
    } finally {
      lock.current = false;
      setLoading(false);
    }
  }

  async function handleRemove(slot) {
    if (lock.current) return;
    lock.current = true;
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const oldPath = currentRecord[`photo_${slot}_path`];
      await removeRecordPhoto(type, currentRecord.id, slot, oldPath);
      const next = { ...currentRecord, [`photo_${slot}_path`]: null };
      if (next.main_photo_slot === slot) next.main_photo_slot = null;
      setCurrentRecord(next);
      onChange?.(next);
      setNotice("Fotoğraf kaldırıldı.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fotoğraf kaldırılmadı.");
    } finally {
      lock.current = false;
      setLoading(false);
    }
  }

  async function handleMain(slot) {
    if (lock.current) return;
    lock.current = true;
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const updated = await setMainPhoto(type, currentRecord.id, slot);
      const next = { ...currentRecord, main_photo_slot: slot };
      setCurrentRecord(next);
      onChange?.(updated);
      setNotice("Ana fotoğraf güncellendi.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ana fotoğraf seçilemedi.");
    } finally {
      lock.current = false;
      setLoading(false);
    }
  }

  return (
    <section className="photo-manager">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Ürün görselleri</p>
          <h3 className="h5 mb-0">Fotoğraflar</h3>
        </div>
        {!editing ? (
          <button className="btn btn-sm btn-outline-primary" onClick={() => setEditing(true)} type="button">
            Fotoğrafları Düzenle
          </button>
        ) : (
          <div className="photo-edit-actions">
            <button className="btn btn-sm btn-outline-secondary" onClick={() => setEditing(false)} type="button">
              Vazgeç
            </button>
            <button className="btn btn-sm btn-primary" onClick={() => setEditing(false)} type="button">
              Kaydet
            </button>
          </div>
        )}
      </div>
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {notice && <div className="alert alert-success" role="status">{notice}</div>}
      {loading && <div className="inline-loading" role="status">Fotoğraf işlemi devam ediyor...</div>}

      <div className="photo-slots">
        {[1, 2, 3].map((slot) => {
          const path = currentRecord[`photo_${slot}_path`];
          const url = path ? photoUrls[path] : null;
          const isMain = currentRecord.main_photo_slot === slot;
          return (
            <article className="photo-slot" key={slot}>
              <div className="photo-slot-title">
                <span>Fotoğraf {slot}</span>
                {isMain && <strong>Ana fotoğraf</strong>}
              </div>
              {url ? (
                <button
                  className="photo-preview-button"
                  onClick={() => openGallery(slot)}
                  type="button"
                >
                  <img alt={`Fotoğraf ${slot}`} src={url} />
                </button>
              ) : (
                <div className="photo-empty" aria-label={`${slot}. fotoğraf alanı boş`}>
                  <span aria-hidden="true">+</span>
                </div>
              )}
              {editing && <div className="photo-actions">
                <label className="btn btn-sm btn-outline-primary mb-0">
                  {path ? "Değiştir" : "Yükle"}
                  <input
                    accept="image/jpeg,image/png,image/webp"
                    disabled={loading}
                    onChange={(event) => handleFile(slot, event)}
                    type="file"
                  />
                </label>
                {path && (
                  <>
                    <button
                      className="btn btn-sm btn-outline-secondary"
                      disabled={loading || isMain}
                      onClick={() => handleMain(slot)}
                      type="button"
                    >
                      Ana yap
                    </button>
                    <button
                      className="btn btn-sm btn-outline-danger"
                      disabled={loading}
                      onClick={() => handleRemove(slot)}
                      type="button"
                    >
                      Kaldır
                    </button>
                  </>
                )}
              </div>}
            </article>
          );
        })}
      </div>

      {preview && (
        <div
          className="lightbox-backdrop photo-lightbox-backdrop"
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
              <strong>{currentRecord.customer}</strong>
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
                >‹</button>
              )}
              <img alt="Büyük fotoğraf" src={preview.photos[preview.index].url} />
              {preview.photos.length > 1 && (
                <button
                  aria-label="Sonraki fotoğraf"
                  className="gallery-nav gallery-nav-next"
                  onClick={() => setPreview((current) => ({
                    ...current,
                    index: (current.index + 1) % current.photos.length,
                  }))}
                  type="button"
                >›</button>
              )}
            </div>
            {preview.photos.length > 1 && (
              <div className="record-photo-thumbnails">
                {preview.photos.map((photo, index) => (
                  <button
                    className={index === preview.index ? "is-active" : ""}
                    key={photo.slot}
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
    </section>
  );
}
