import { useEffect, useState } from "react";
import { getPhotoUrls, RECORD_TYPES } from "../data/records";
import { formatDate, formatTimestamp, getTodayInIstanbul } from "../utils/dates";

export default function PrintOrder({ type, record, materials }) {
  const [photoUrls, setPhotoUrls] = useState({});
  const config = RECORD_TYPES[type];

  useEffect(() => {
    let active = true;
    const paths = [1, 2, 3]
      .map((slot) => record[`photo_${slot}_path`])
      .filter(Boolean);
    if (!paths.length) {
      getPhotoUrls([]).then((urls) => {
        if (active) setPhotoUrls(urls);
      });
      return () => { active = false; };
    }
    getPhotoUrls(paths).then((urls) => {
      if (active) setPhotoUrls(urls);
    });
    return () => { active = false; };
  }, [record]);

  const photos = [1, 2, 3]
    .map((slot) => ({
      slot,
      url: photoUrls[record[`photo_${slot}_path`]],
    }))
    .filter((photo) => photo.url);
  const orderedPhotos = record.main_photo_slot
    ? [
        ...photos.filter((photo) => photo.slot === record.main_photo_slot),
        ...photos.filter((photo) => photo.slot !== record.main_photo_slot),
      ]
    : photos;

  return (
    <article className="print-order-sheet">
      <header className="print-order-header">
        <img alt="Mod Display" src="/mod-display-logo.svg" />
        <div>
          <h1>MOD DISPLAY</h1>
          <p>ÜRETİM / {config.label.toLocaleUpperCase("tr-TR")} FORMU</p>
        </div>
        <div className="print-order-meta">
          <span><b>Sipariş tarihi</b>{formatDate(record.order_date)}</span>
          <span><b>Termin tarihi</b>{formatDate(record.due_date)}</span>
        </div>
      </header>

      <section className="print-order-section">
        <h2>Müşteri ve Sipariş Bilgileri</h2>
        <dl>
          <div><dt>Müşteri</dt><dd>{record.customer || "—"}</dd></div>
          <div><dt>{config.nameLabel}</dt><dd>{record[config.nameField] || "—"}</dd></div>
          <div><dt>Adet</dt><dd>{record.quantity ?? "—"}</dd></div>
          <div><dt>Renk / RAL</dt><dd>{record.color_ral || "—"}</dd></div>
        </dl>
      </section>

      <section className="print-order-section">
        <h2>Ürün ve Ölçü Bilgileri</h2>
        <dl>
          <div><dt>Koli Ölçüsü</dt><dd>{record.package_size || "—"}</dd></div>
          <div><dt>Palet Bilgisi</dt><dd>{record.pallet_info || "—"}</dd></div>
          <div><dt>Üretim durumu</dt><dd>{record.status || "—"}</dd></div>
          {record.completed_at && (
            <div><dt>Tamamlanma</dt><dd>{formatTimestamp(record.completed_at)}</dd></div>
          )}
        </dl>
      </section>

      {orderedPhotos.length > 0 && (
        <section className="print-order-section print-photo-section">
          <h2>Ürün Fotoğrafları</h2>
          <div className="print-order-photos">
            {orderedPhotos.map((photo, index) => (
              <figure key={photo.slot}>
                <img alt={`${record.customer} ürün fotoğrafı ${index + 1}`} src={photo.url} />
                <figcaption>Fotoğraf {index + 1}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <section className="print-order-section print-material-section">
        <h2>Malzeme Dökümü</h2>
        <table>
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
              <tr key={row.id || `print-${index}`}>
                <td>{index + 1}</td>
                <td>{row.part_name || "—"}</td>
                <td>{row.material_type || "—"}</td>
                <td>{row.measure || "—"}</td>
                <td>{row.quantity}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {materials.length === 0 && <p className="print-empty">Malzeme dökümü bulunmuyor.</p>}
      </section>

      <section className="print-order-section">
        <h2>Açıklamalar</h2>
        <p className="print-order-notes">{record.notes || "Not eklenmemiş."}</p>
      </section>

      <footer>
        <span>Mod Display | Üretim Takip Sistemi</span>
        <span>{formatDate(getTodayInIstanbul())}</span>
      </footer>
    </article>
  );
}
