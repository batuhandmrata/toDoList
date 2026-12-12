import {
  getDueInfo,
  getStageWaitingDays,
  getTodayInIstanbul,
} from "./dates.js";

export const PRODUCTION_STAGE_STATUSES = [
  "Bekliyor",
  "Üretimde",
  "Boyada",
  "Paketlemede",
  "Üretim Tamamlandı",
];

export const SHIPPING_STAGE_STATUSES = [
  "Sevke Hazır",
  "Sevk Edildi",
];

export const PRODUCTION_STATUSES = [
  ...PRODUCTION_STAGE_STATUSES,
  ...SHIPPING_STAGE_STATUSES,
];

export const STATUS_ALIASES = {
  Boyanıyor: "Boyada",
  Paketleme: "Paketlemede",
  Paketleniyor: "Paketlemede",
  Paket: "Paketlemede",
  Tamamlandı: "Üretim Tamamlandı",
};

export function normalizeProductionStatus(record) {
  if (!record) return record;
  if (!PRODUCTION_STATUSES.includes(record.status) && STATUS_ALIASES[record.status]) {
    return { ...record, status: STATUS_ALIASES[record.status] };
  }
  return record;
}

export const STATUS_TONES = {
  Bekliyor: "slate",
  Üretimde: "blue",
  Boyada: "purple",
  Paketlemede: "amber",
  "Üretim Tamamlandı": "green",
  "Sevke Hazır": "teal",
  "Sevk Edildi": "emerald",
};

export function getStatusTone(status) {
  return STATUS_TONES[status] || "slate";
}

export function getActiveUniqueRecords(records = []) {
  const seen = new Set();
  return records.filter((record) => {
    if (!record || record.is_archived || seen.has(record.id)) return false;
    seen.add(record.id);
    return true;
  });
}

export function computeProductionMetrics(records = [], today = getTodayInIstanbul()) {
  const activeRecords = getActiveUniqueRecords(records);
  return {
    total: activeRecords.length,
    inProduction: activeRecords.filter((item) => item.status === "Üretimde").length,
    inPaint: activeRecords.filter((item) => item.status === "Boyada").length,
    inPackaging: activeRecords.filter((item) => item.status === "Paketlemede").length,
    completed: activeRecords.filter((item) => item.status === "Üretim Tamamlandı").length,
    readyToShip: activeRecords.filter((item) => item.status === "Sevke Hazır").length,
    shipped: activeRecords.filter((item) => item.status === "Sevk Edildi").length,
    overdue: activeRecords.filter((item) => getDueInfo(item, today)?.isOverdue).length,
  };
}

export function computeStageBottlenecks(
  records = [],
  logsByRecordId = {},
  today = getTodayInIstanbul()
) {
  const activeRecords = getActiveUniqueRecords(records);

  const stageSummaries = PRODUCTION_STATUSES.map((stage) => {
    const stageItems = activeRecords.filter(
      (item) => (item.status || "Bekliyor") === stage
    );
    const stageWaitDays = stageItems.map((item) =>
      getStageWaitingDays(item, logsByRecordId[item.id] || [], today)
    );
    const maxDays = stageWaitDays.length ? Math.max(...stageWaitDays) : 0;
    return {
      stage,
      count: stageItems.length,
      maxDays,
    };
  });

  const waitingRecords = activeRecords
    .filter(
      (item) =>
        item.status !== "Üretim Tamamlandı" &&
        item.status !== "Sevk Edildi" &&
        !(item.is_completed && item.status !== "Sevke Hazır")
    )
    .map((item) => ({
      item,
      days: getStageWaitingDays(item, logsByRecordId[item.id] || [], today),
    }))
    .sort((left, right) => {
      if (right.days !== left.days) return right.days - left.days;
      if (!left.item.due_date && !right.item.due_date) return 0;
      if (!left.item.due_date) return 1;
      if (!right.item.due_date) return -1;
      return String(left.item.due_date).localeCompare(String(right.item.due_date));
    });

  return {
    activeCount: activeRecords.length,
    stageSummaries,
    waitingRecords,
  };
}

export function computeDeliveryRisks(records = [], today = getTodayInIstanbul()) {
  const activeRecords = getActiveUniqueRecords(records);
  return activeRecords
    .map((item) => ({ item, due: getDueInfo(item, today) }))
    .filter(({ due }) => Boolean(due))
    .sort((left, right) => left.due.daysRemaining - right.due.daysRemaining);
}
