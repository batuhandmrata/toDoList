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
    !record.due_date
  ) {
    return null;
  }

  const datePart = String(record.due_date).match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  const dueTime = Date.parse(`${datePart}T00:00:00Z`);
  const todayTime = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(dueTime) || Number.isNaN(todayTime)) {
    return null;
  }

  const daysRemaining = Math.round((dueTime - todayTime) / MILLISECONDS_PER_DAY);
  if (daysRemaining < 0) {
    return {
      label: `${Math.abs(daysRemaining)} gün gecikti`,
      tone: "danger",
    };
  }
  if (daysRemaining === 0) {
    return { label: "Bugün termin", tone: "danger" };
  }
  if (daysRemaining <= 3) {
    return { label: `${daysRemaining} gün kaldı`, tone: "danger" };
  }
  if (daysRemaining <= 6) {
    return { label: `${daysRemaining} gün kaldı`, tone: "warning" };
  }
  if (daysRemaining <= 10) {
    return { label: `${daysRemaining} gün kaldı`, tone: "success" };
  }

  return { label: `${daysRemaining} gün kaldı`, tone: "muted" };
}
