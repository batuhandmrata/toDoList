export const PRODUCTION_STATUSES = [
  "Bekliyor",
  "Üretimde",
  "Boyada",
  "Sevke Hazır",
  "Sevk Edildi",
];

export const SAMPLE_STATUSES = [
  "Bekliyor", "Üretimde", "Boyada", "Paketlemede",
  "Üretim Tamamlandı", "Sevke Hazır", "Sevk Edildi",
];

export const ORDER_STAGES = ["Üretimde", "Boyada", "Paketlemede", "Kısmi Sevk"];

export const STATUS_ALIASES = {
  Boyanıyor: "Boyada",
  Paketlemede: "Üretimde",
  Paketleme: "Üretimde",
  Paketleniyor: "Üretimde",
  Paket: "Üretimde",
  Tamamlandı: "Sevk Edildi",
};

export const STATUS_TONES = {
  Bekliyor: "amber",
  Üretimde: "blue",
  Boyada: "purple",
  Paketlemede: "blue",
  "Kısmi Sevk": "teal",
  "Üretim Tamamlandı": "green",
  "Sevke Hazır": "teal",
  "Sevk Edildi": "green",
};

export function getStatusTone(status) {
  return STATUS_TONES[status] || "slate";
}

export function normalizeProductionStatus(record, type = "orders") {
  if (!record) return record;

  let nextStatus = record.status;
  if (type === "samples") {
    if (nextStatus === "Boyanıyor") nextStatus = "Boyada";
    if (["Paketleme", "Paketleniyor", "Paket"].includes(nextStatus)) nextStatus = "Paketlemede";
    if (nextStatus === "Tamamlandı") nextStatus = "Üretim Tamamlandı";
  } else if (nextStatus === "Üretim Tamamlandı" || nextStatus === "Tamamlandı") {
    nextStatus = record.is_completed ? "Sevk Edildi" : "Sevke Hazır";
  } else if (!PRODUCTION_STATUSES.includes(nextStatus) && STATUS_ALIASES[nextStatus]) {
    nextStatus = STATUS_ALIASES[nextStatus];
  }

  const hasChanged = nextStatus !== record.status;
  if (!hasChanged && record.produced_qty !== undefined) {
    return record;
  }

  return {
    ...record,
    status: nextStatus || "Bekliyor",
    produced_qty: Number(record.produced_qty ?? 0),
    painted_qty: Number(record.painted_qty ?? 0),
    ready_to_ship_qty: Number(record.ready_to_ship_qty ?? 0),
    shipped_qty: Number(record.shipped_qty ?? 0),
  };
}

export function formatCount(value) {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "0";
  return new Intl.NumberFormat("tr-TR").format(num);
}

export function calculateRemainingToShip(orderQty, shippedQty) {
  const total = Math.max(0, Number(orderQty ?? 0));
  const shipped = Math.max(0, Number(shippedQty ?? 0));
  return Math.max(0, total - shipped);
}

export function calculateTotalShippedFromLogs(logs = []) {
  return (logs || []).reduce((sum, log) => {
    if (!log || log.is_deleted || log.action_type !== "shipment") return sum;
    const qty = Number(log.shipped_qty ?? 0);
    return Number.isFinite(qty) && qty > 0 ? sum + qty : sum;
  }, 0);
}

export function getProductionNotes(logs) {
  return logs.filter((log) => log.action_type !== "shipment" && !log.is_deleted);
}

export function validateNewShipment({ shipmentQty }) {
  const num = Number(shipmentQty);
  if (!Number.isInteger(num) || num <= 0) {
    return { ok: false, error: "Sevk edilen adet 0'dan büyük bir tam sayı olmalıdır." };
  }

  return { ok: true, shipmentQty: num };
}
