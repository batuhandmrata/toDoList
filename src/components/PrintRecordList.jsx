import { RECORD_TYPES } from "../data/records";
import { formatDate, getTodayInIstanbul } from "../utils/dates";
import { formatCount, ORDER_STAGES } from "../utils/production";
import { getMainPhotoPath } from "../utils/image";

export default function PrintRecordList({ type, items, sheetRef, photoUrls }) {
  const config = RECORD_TYPES[type];

  return (
    <article aria-hidden="true" className="print-list-page">
      <div className="print-list-sheet" ref={sheetRef}>
        <header className="print-list-header">
          <img alt="Mod Display" src="/mod-display-logo.svg" />
          <div>
            <h1>{type === "orders" ? "SİPARİŞ LİSTESİ" : "NUMUNE LİSTESİ"}</h1>
            <p>Listelenen kayıtlar · {items.length} kayıt · {formatDate(getTodayInIstanbul())}</p>
          </div>
        </header>
        <table>
          <colgroup>
            <col style={{ width: "4%" }} />
            <col style={{ width: "8%" }} />
            <col style={{ width: "13%" }} />
            <col style={{ width: "17%" }} />
            <col style={{ width: "7%" }} />
            <col style={{ width: "9%" }} />
            <col style={{ width: "10%" }} />
            <col style={{ width: "12%" }} />
            <col style={{ width: "20%" }} />
          </colgroup>
          <thead>
            <tr><th>No</th><th>Fotoğraf</th><th>Müşteri</th><th>{config.nameLabel}</th><th>Adet</th><th>Renk / RAL</th><th>Termin</th><th>Durum</th><th>Not</th></tr>
          </thead>
          <tbody>
            {items.map(({ record }, index) => {
              const status = record.is_completed
                ? "Tamamlandı"
                : type === "orders"
                  ? ORDER_STAGES.filter((stage) => (record.active_stages || []).includes(stage)).join(", ") || "Aşama seçilmedi"
                  : record.status || "—";
              const photoPath = getMainPhotoPath(record);
              return (
                <tr key={record.id}>
                  <td>{index + 1}</td>
                  <td>{photoPath && photoUrls[photoPath] ? <img className="print-list-photo" alt="" src={photoUrls[photoPath]} /> : "—"}</td>
                  <td>{record.customer || "—"}</td>
                  <td>{record[config.nameField] || "—"}</td>
                  <td>{formatCount(record.quantity)}</td>
                  <td>{record.color_ral || "—"}</td>
                  <td>{formatDate(record.due_date)}</td>
                  <td>{status}</td>
                  <td className="print-list-note">{record.notes || "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <footer>Mod Display | Üretim Takip Sistemi</footer>
      </div>
    </article>
  );
}
