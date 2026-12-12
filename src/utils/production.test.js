import assert from "node:assert/strict";
import test from "node:test";
import {
  getDueInfo,
  getStageWaitingDays,
  getTodayInIstanbul,
} from "./dates.js";
import {
  computeDeliveryRisks,
  computeProductionMetrics,
  computeStageBottlenecks,
  normalizeProductionStatus,
  PRODUCTION_STAGE_STATUSES,
  PRODUCTION_STATUSES,
  SHIPPING_STAGE_STATUSES,
} from "./production.js";

test("production and shipping statuses are separated and complete", () => {
  assert.deepEqual(PRODUCTION_STAGE_STATUSES, [
    "Bekliyor",
    "Üretimde",
    "Boyada",
    "Paketlemede",
    "Üretim Tamamlandı",
  ]);
  assert.deepEqual(SHIPPING_STAGE_STATUSES, [
    "Sevke Hazır",
    "Sevk Edildi",
  ]);
  assert.deepEqual(PRODUCTION_STATUSES, [
    "Bekliyor",
    "Üretimde",
    "Boyada",
    "Paketlemede",
    "Üretim Tamamlandı",
    "Sevke Hazır",
    "Sevk Edildi",
  ]);
});

test("normalizeProductionStatus maps legacy aliases without altering valid statuses", () => {
  assert.equal(normalizeProductionStatus({ status: "Boyanıyor" }).status, "Boyada");
  assert.equal(normalizeProductionStatus({ status: "Paketleme" }).status, "Paketlemede");
  assert.equal(normalizeProductionStatus({ status: "Paketleniyor" }).status, "Paketlemede");
  assert.equal(normalizeProductionStatus({ status: "Tamamlandı" }).status, "Üretim Tamamlandı");
  assert.equal(normalizeProductionStatus({ status: "Sevk Edildi" }).status, "Sevk Edildi");
  assert.equal(normalizeProductionStatus({ status: "Üretim Tamamlandı" }).status, "Üretim Tamamlandı");
});

test("getTodayInIstanbul respects Europe/Istanbul timezone", () => {
  // 2026-12-12T21:30:00Z is 2026-12-13 00:30 in Europe/Istanbul (UTC+3)
  const utcLate = new Date("2026-12-12T21:30:00Z");
  assert.equal(getTodayInIstanbul(utcLate), "2026-12-13");
});

test("getDueInfo colors risk levels and suppresses completed, shipped, and archived records", () => {
  const today = "2026-12-12";

  const overdue = getDueInfo({ due_date: "2026-12-10", status: "Üretimde" }, today);
  assert.equal(overdue.tone, "danger");
  assert.equal(overdue.isOverdue, true);
  assert.equal(overdue.label, "2 gün gecikti");

  const due1Day = getDueInfo({ due_date: "2026-12-13", status: "Boyada" }, today);
  assert.equal(due1Day.tone, "danger");
  assert.equal(due1Day.isOverdue, false);

  const due3Days = getDueInfo({ due_date: "2026-12-15", status: "Paketlemede" }, today);
  assert.equal(due3Days.tone, "danger");
  assert.equal(due3Days.isOverdue, false);

  const dueToday = getDueInfo({ due_date: "2026-12-12", status: "Üretimde" }, today);
  assert.equal(dueToday.tone, "warning");
  assert.equal(dueToday.label, "Bugün termin");

  const due4Days = getDueInfo({ due_date: "2026-12-16", status: "Bekliyor" }, today);
  assert.equal(due4Days.tone, "warning");

  const due6Days = getDueInfo({ due_date: "2026-12-18", status: "Bekliyor" }, today);
  assert.equal(due6Days.tone, "warning");

  const due10Days = getDueInfo({ due_date: "2026-12-22", status: "Bekliyor" }, today);
  assert.equal(due10Days.tone, "muted");

  assert.equal(getDueInfo({ due_date: "2026-12-01", is_completed: true, status: "Üretimde" }, today), null);
  assert.equal(getDueInfo({ due_date: "2026-12-01", status: "Üretim Tamamlandı" }, today), null);
  assert.equal(getDueInfo({ due_date: "2026-12-01", status: "Sevk Edildi" }, today), null);
  assert.equal(getDueInfo({ due_date: "2026-12-01", is_archived: true, status: "Üretimde" }, today), null);
});

test("computeProductionMetrics deduplicates records, excludes archive, and counts orders rather than unit quantity", () => {
  const today = "2026-12-12";
  const records = [
    { id: "1", status: "Üretimde", quantity: 500, due_date: "2026-12-10", is_archived: false },
    { id: "1", status: "Üretimde", quantity: 500, due_date: "2026-12-10", is_archived: false }, // duplicate id
    { id: "2", status: "Boyada", quantity: 200, due_date: "2026-12-14", is_archived: false },
    { id: "3", status: "Paketlemede", quantity: 100, due_date: "2026-12-17", is_archived: false },
    { id: "4", status: "Üretim Tamamlandı", quantity: 300, due_date: "2026-12-01", is_completed: true, is_archived: false },
    { id: "5", status: "Sevke Hazır", quantity: 50, due_date: "2026-12-11", is_completed: false, is_archived: false },
    { id: "6", status: "Sevk Edildi", quantity: 80, due_date: "2026-12-01", is_archived: false },
    { id: "7", status: "Üretimde", quantity: 999, due_date: "2026-12-01", is_archived: true }, // archived
  ];

  const metrics = computeProductionMetrics(records, today);
  assert.deepEqual(metrics, {
    total: 6,
    inProduction: 1,
    inPaint: 1,
    inPackaging: 1,
    completed: 1,
    readyToShip: 1,
    shipped: 1,
    overdue: 2, // id "1" and id "5" (not "4", "6", or archived "7")
  });
});

test("getStageWaitingDays uses stage entry log rather than subsequent note logs", () => {
  const today = "2026-12-12";
  const record = {
    id: "ord-1",
    status: "Boyada",
    created_at: "2026-12-01T08:00:00Z",
    updated_at: "2026-12-11T10:00:00Z",
  };
  const logs = [
    // Most recent log is just a note while already in Boyada
    {
      id: "log-3",
      status_from: "Boyada",
      status_to: "Boyada",
      action_type: "note",
      created_at: "2026-12-11T10:00:00Z",
      is_deleted: false,
    },
    // Actual transition into Boyada happened on Dec 7
    {
      id: "log-2",
      status_from: "Üretimde",
      status_to: "Boyada",
      action_type: "status",
      created_at: "2026-12-07T09:00:00Z",
      is_deleted: false,
    },
  ];

  assert.equal(getStageWaitingDays(record, logs, today), 5);
});

test("computeStageBottlenecks and computeDeliveryRisks rank accurately", () => {
  const today = "2026-12-12";
  const records = [
    { id: "a", status: "Boyada", due_date: "2026-12-14", created_at: "2026-12-05T09:00:00Z", updated_at: "2026-12-06T09:00:00Z" },
    { id: "b", status: "Sevke Hazır", due_date: "2026-12-11", is_completed: true, created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-03T09:00:00Z" },
    { id: "c", status: "Üretim Tamamlandı", due_date: "2026-12-02", is_completed: true, created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-02T09:00:00Z" },
    { id: "d", status: "Sevk Edildi", due_date: "2026-12-01", created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-02T09:00:00Z" },
  ];
  const logs = {
    a: [{ status_from: "Üretimde", status_to: "Boyada", created_at: "2026-12-06T09:00:00Z", is_deleted: false }],
    b: [{ status_from: "Üretim Tamamlandı", status_to: "Sevke Hazır", created_at: "2026-12-03T09:00:00Z", is_deleted: false }],
  };

  const bottlenecks = computeStageBottlenecks(records, logs, today);
  assert.equal(bottlenecks.waitingRecords.length, 2);
  assert.equal(bottlenecks.waitingRecords[0].item.id, "b");
  assert.equal(bottlenecks.waitingRecords[0].days, 9);
  assert.equal(bottlenecks.waitingRecords[1].item.id, "a");
  assert.equal(bottlenecks.waitingRecords[1].days, 6);

  // Delivery risks should only include "a" (since "b" has is_completed: true, "c" is Üretim Tamamlandı, "d" is Sevk Edildi)
  const risks = computeDeliveryRisks(records, today);
  assert.equal(risks.length, 1);
  assert.equal(risks[0].item.id, "a");
});
