const ISTANBUL_TIME_ZONE = "Europe/Istanbul";
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export function getTodayInIstanbul(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ISTANBUL_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function formatDate(date) {
  if (!date) {
    return "—";
  }

  const match = String(date).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "—";
}

export function formatTimestamp(timestamp) {
  if (!timestamp) {
    return "—";
  }

  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  return new Intl.DateTimeFormat("tr-TR", {
    timeZone: ISTANBUL_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function getDueInfo(record, today = getTodayInIstanbul()) {
  if (
    !record ||
    record.is_completed ||
    record.is_archived ||
    record.status === "Üretim Tamamlandı" ||
    record.status === "Sevk Edildi" ||
    !record.due_date
  ) {
    return null;
  }

  const dueTime = Date.parse(`${record.due_date}T00:00:00Z`);
  const todayTime = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(dueTime) || Number.isNaN(todayTime)) {
    return null;
  }

  const daysRemaining = Math.round((dueTime - todayTime) / MILLISECONDS_PER_DAY);
  if (daysRemaining < 0) {
    return {
      label: `${Math.abs(daysRemaining)} gün gecikti`,
      tone: "danger",
      daysRemaining,
      isOverdue: true,
    };
  }
  if (daysRemaining === 0) {
    return {
      label: "Bugün termin",
      tone: "warning",
      daysRemaining,
      isOverdue: false,
    };
  }
  if (daysRemaining <= 3) {
    return {
      label: `${daysRemaining} gün kaldı`,
      tone: "danger",
      daysRemaining,
      isOverdue: false,
    };
  }
  if (daysRemaining <= 6) {
    return {
      label: `${daysRemaining} gün kaldı`,
      tone: "warning",
      daysRemaining,
      isOverdue: false,
    };
  }

  return {
    label: `${daysRemaining} gün kaldı`,
    tone: "muted",
    daysRemaining,
    isOverdue: false,
  };
}

export function getDaysSinceInIstanbul(timestamp, today = getTodayInIstanbul()) {
  if (!timestamp) return 0;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 0;

  const enteredDay = getTodayInIstanbul(date);
  const enteredTime = Date.parse(`${enteredDay}T00:00:00Z`);
  const todayTime = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(enteredTime) || Number.isNaN(todayTime)) return 0;
  return Math.max(0, Math.round((todayTime - enteredTime) / MILLISECONDS_PER_DAY));
}

export function getStageEnteredAt(record, logs = []) {
  if (!record) return null;
  const currentStatus = record.status || "Bekliyor";
  const sortedLogs = [...(logs || [])]
    .filter((log) => log && !log.is_deleted && log.created_at)
    .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));

  const transitionLog = sortedLogs.find(
    (log) => log.status_to === currentStatus && log.status_from !== currentStatus
  );
  if (transitionLog?.created_at) {
    return transitionLog.created_at;
  }

  if (currentStatus === "Bekliyor") {
    return record.created_at || record.updated_at || null;
  }

  return record.updated_at || record.created_at || null;
}

export function getStageWaitingDays(record, logs = [], today = getTodayInIstanbul()) {
  const enteredAt = getStageEnteredAt(record, logs);
  return getDaysSinceInIstanbul(enteredAt, today);
}
