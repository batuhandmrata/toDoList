import { RECORD_TYPES } from "../data/records";
import { formatDate, formatTimestamp, getTodayInIstanbul } from "../utils/dates";
import { parsePackageInfo } from "../utils/package";
import { calculateRemainingToShip, calculateTotalShippedFromLogs, formatCount } from "../utils/production";

export default function PrintOrder({ type, record, materials, photoUrls, shipments }) {
  const config = RECORD_TYPES[type];
  const packageInfo = parsePackageInfo(record.package_size);
  const shipped = calculateTotalShippedFromLogs(shipments);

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
    <article className={`print-order-sheet${materials.length >= 10 ? " print-order-compact" : ""}`}>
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
              <div className={record.completed_at ? "print-pallet-info" : "print-pallet-info print-pallet-full"}><dt>Palet Bilgisi</dt><dd>{record.pallet_info || "—"}</dd></div>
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

          <section className="print-order-section">
            <h2>Açıklamalar</h2>
            <p className="print-order-notes">{record.notes || ""}</p>
          </section>

          <section className="print-order-section print-material-section">
            <h2>Malzeme Dökümü</h2>
            <table className={type === "orders" ? "print-order-materials" : undefined}>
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
                  <tr key={row.id || `print-${index}`}>
                    <td>{index + 1}</td>
                    <td>{row.part_name || "—"}</td>
                    <td>{row.material_type || "—"}</td>
                    <td>{row.measure || "—"}</td>
                    <td>{row.quantity}</td>
                    {type === "orders" && <td>{row.is_customer_supplied ? "Evet" : "—"}</td>}
                  </tr>
                ))}
                {materials.length === 0 && Array.from({ length: 4 }, (_, index) => (
                  <tr className="print-blank-row" key={`blank-${index}`}>
                    {Array.from({ length: type === "orders" ? 6 : 5 }, (_, cell) => <td key={cell} />)}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {type === "orders" && (
            <section className="print-order-section print-shipment-section">
              <h2>Sevkiyat Özeti ve Geçmişi</h2>
              <div className="print-shipment-summary">
                <span>Sevk Edilen: <strong>{formatCount(shipped)}</strong></span>
                <span>Kalan: <strong>{formatCount(calculateRemainingToShip(record.quantity, shipped))}</strong></span>
              </div>
              <table>
                <thead><tr><th>Sevkiyat</th><th>Tarih</th><th>Adet</th><th>Not / Plaka / İrsaliye</th></tr></thead>
                <tbody>
                  {shipments.length ? shipments.map((shipment, index) => (
                    <tr key={shipment.id}>
                      <td>{index + 1}. Sevkiyat</td>
                      <td>{formatDate(shipment.shipped_at)}</td>
                      <td>{formatCount(shipment.shipped_qty)}</td>
                      <td>{shipment.description || "—"}</td>
                    </tr>
                  )) : <tr><td colSpan="4">Henüz sevkiyat kaydı yok.</td></tr>}
                </tbody>
              </table>
            </section>
          )}
        </div>

        <div className="print-order-bottom">
          <footer>
            <span>Mod Display | Üretim Takip Sistemi</span>
            <span>{formatDate(getTodayInIstanbul())}</span>
          </footer>
        </div>
      </div>
    </article>
  );
}
