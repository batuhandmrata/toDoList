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

function parseNonNegativeInt(raw, label) {
  if (raw === "" || raw === null || raw === undefined) {
    return { ok: false, error: `${label} alanı boş bırakılamaz.` };
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0) {
    return { ok: false, error: `${label} negatif olamaz ve tam sayı olmalıdır.` };
  }
  return { ok: true, value: num };
}

export function validateStageQuantities({
  orderQty,
  producedQty,
  paintedQty,
  readyToShipQty,
  shippedQty = 0,
}) {
  const totalOrder = Number(orderQty ?? 0);
  const totalShipped = Number(shippedQty ?? 0);

  const pRes = parseNonNegativeInt(producedQty, "Üretildi");
  if (!pRes.ok) return pRes;
  const bRes = parseNonNegativeInt(paintedQty, "Boyandı");
  if (!bRes.ok) return bRes;
  const rRes = parseNonNegativeInt(readyToShipQty, "Sevke hazır");
  if (!rRes.ok) return rRes;

  const produced = pRes.value;
  const painted = bRes.value;
  const readyToShip = rRes.value;

  if (produced > totalOrder) {
    return {
      ok: false,
      error: `Üretilen miktar (${formatCount(produced)}), sipariş miktarını (${formatCount(totalOrder)}) geçemez.`,
    };
  }
  if (painted > produced) {
    return {
      ok: false,
      error: `Boyanan miktar (${formatCount(painted)}), üretilen miktarı (${formatCount(produced)}) geçemez.`,
    };
  }
  if (readyToShip > painted) {
    return {
      ok: false,
      error: `Sevke hazır miktar (${formatCount(readyToShip)}), boyanan miktarı (${formatCount(painted)}) geçemez.`,
    };
  }
  if (totalShipped > readyToShip) {
    return {
      ok: false,
      error: `Sevke hazır miktar (${formatCount(readyToShip)}), toplam sevk edilen miktardan (${formatCount(totalShipped)}) küçük olamaz.`,
    };
  }

  return {
    ok: true,
    values: {
      producedQty: produced,
      paintedQty: painted,
      readyToShipQty: readyToShip,
    },
  };
}

export function validateNewShipment({
  orderQty,
  readyToShipQty,
  totalShippedQty = 0,
  shipmentQty,
}) {
  const num = Number(shipmentQty);
  if (!Number.isInteger(num) || num <= 0) {
    return { ok: false, error: "Sevk edilen adet 0'dan büyük bir tam sayı olmalıdır." };
  }

  const totalOrder = Number(orderQty ?? 0);
  const ready = Number(readyToShipQty ?? 0);
  const shipped = Number(totalShippedQty ?? 0);
  const nextTotal = shipped + num;

  if (nextTotal > ready) {
    return {
      ok: false,
      error: `Toplam sevk edilen (${formatCount(nextTotal)}), sevke hazır miktarı (${formatCount(ready)}) geçemez.`,
    };
  }
  if (nextTotal > totalOrder) {
    return {
      ok: false,
      error: `Toplam sevk edilen (${formatCount(nextTotal)}), sipariş miktarını (${formatCount(totalOrder)}) geçemez.`,
    };
  }

  return { ok: true, shipmentQty: num, nextTotal };
}
