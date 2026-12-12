import { RECORD_TYPES } from "../data/records";
import { formatDate, formatTimestamp, getTodayInIstanbul } from "../utils/dates";
import { parsePackageInfo } from "../utils/package";

export default function PrintOrder({ type, record, materials, photoUrls, attachments }) {
  const config = RECORD_TYPES[type];
  const packageInfo = parsePackageInfo(record.package_size);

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
      <div className="print-order-body">
        <header className="print-order-header">
          <img alt="Mod Display" src="/mod-display-logo.svg" />
          <h1>ÜRETİM VE {type === "orders" ? "SİPARİŞ" : "NUMUNE"} FORMU</h1>
          <div className="print-order-meta">
            <span><b>Sipariş tarihi</b>{formatDate(record.order_date)}</span>
            <span className="print-order-highlight"><b>Termin tarihi</b>{formatDate(record.due_date)}</span>
          </div>
        </header>

        <div className="print-order-sections">
          <section className="print-order-section">
            <h2>Müşteri ve Sipariş Bilgileri</h2>
            <dl>
              <div><dt>Müşteri</dt><dd>{record.customer || "—"}</dd></div>
              <div><dt>{config.nameLabel}</dt><dd>{record[config.nameField] || "—"}</dd></div>
              <div className="print-order-highlight"><dt>Adet</dt><dd>{record.quantity ?? "—"}</dd></div>
              <div><dt>Renk / RAL</dt><dd>{record.color_ral || "—"}</dd></div>
            </dl>
          </section>

          <section className="print-order-section">
            <h2>Ürün ve Ölçü Bilgileri</h2>
            <dl>
              <div><dt>Koli Ölçüsü</dt><dd>{packageInfo.package_size || "—"}</dd></div>
              <div><dt>Koli İçi Adet</dt><dd>{packageInfo.package_capacity ? `${packageInfo.package_capacity} adet` : "—"}</dd></div>
              <div><dt>Kapak</dt><dd>{packageInfo.cover_type || "—"}</dd></div>
              <div><dt>Kalite</dt><dd>{packageInfo.wave_quality || "—"}</dd></div>
              <div className="print-pallet-info"><dt>Palet Bilgisi</dt><dd>{record.pallet_info || "—"}</dd></div>
              <div><dt>Üretim durumu</dt><dd>{record.is_archived ? "ARŞİV" : (record.status || "—")}</dd></div>
              {record.completed_at && (
                <div><dt>Tamamlanma</dt><dd>{formatTimestamp(record.completed_at)}</dd></div>
              )}
            </dl>
          </section>

          {orderedPhotos.length > 0 && (
            <section className="print-order-section print-photo-section">
              <h2>Ürün Fotoğrafları</h2>
              <div className="print-order-photos" style={{ "--photo-count": orderedPhotos.length }}>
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
                  <tr key={row.id || `print-${index}`}>
                    <td>{index + 1}</td>
                    <td>{row.part_name || "—"}</td>
                    <td>{row.material_type || "—"}</td>
                    <td>{row.measure || "—"}</td>
                    <td>{row.quantity}</td>
                    {type === "orders" && (
                      <>
                        <td>{row.is_ordered ? "Evet" : "Hayır"}</td>
                        <td>{row.is_received ? "Evet" : "Hayır"}</td>
                      </>
                    )}
                  </tr>
                ))}
                {materials.length === 0 && Array.from({ length: 4 }, (_, index) => (
                  <tr className="print-blank-row" key={`blank-${index}`}>
                    {Array.from({ length: type === "orders" ? 7 : 5 }, (_, cell) => <td key={cell} />)}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {attachments.length > 0 && (
            <section className="print-order-section">
              <h2>Teknik Dokümanlar</h2>
              <ul className="print-attachment-list">
                {attachments.map((attachment) => (
                  <li key={attachment.id}>
                    {attachment.file_name} · {attachment.category || "Diğer"}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <div className="print-order-bottom">
          <section className="print-order-section">
            <h2>Açıklamalar</h2>
            <p className="print-order-notes">{record.notes || ""}</p>
          </section>

          <section className="print-signatures" aria-label="Onay ve imzalar">
            <div>Hazırlayan</div>
            <div>Üretim Sorumlusu</div>
            <div>Kalite Kontrol / Sevkiyat</div>
          </section>
          <footer>
            <span>Mod Display | Üretim Takip Sistemi</span>
            <span>{formatDate(getTodayInIstanbul())}</span>
          </footer>
        </div>
      </div>
    </article>
  );
}
