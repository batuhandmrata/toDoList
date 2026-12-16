import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateRemainingToShip,
  calculateTotalShippedFromLogs,
  getProductionNotes,
  normalizeProductionStatus,
  validateNewShipment,
} from "./production.js";
import { getDueInfo, getTodayInIstanbul } from "./dates.js";
import { getMainPhotoPath } from "./image.js";

test("üretim notları sevkiyatları ve silinen kayıtları içermez", () => {
  const logs = [
    { id: 1, action_type: "note", description: "Üretim notu" },
    { id: 2, action_type: null, description: "Eski not" },
    { id: 3, action_type: "shipment", description: "Sevkiyat" },
    { id: 4, action_type: "note", is_deleted: true, description: "Silinmiş not" },
  ];
  assert.deepEqual(getProductionNotes(logs).map((log) => log.id), [1, 2]);
});

test("sipariş ve numune eski durumları kendi akışlarına göre gösterilir", () => {
  assert.equal(normalizeProductionStatus({ status: "Paketleme" }).status, "Üretimde");
  assert.equal(normalizeProductionStatus({ status: "Paketleme" }, "samples").status, "Paketlemede");
  assert.equal(normalizeProductionStatus({ status: "Tamamlandı" }, "samples").status, "Üretim Tamamlandı");
  assert.equal(normalizeProductionStatus({ status: "Boyanıyor" }).status, "Boyada");
});

test("sevkiyatlar aşama ön koşulu ve sipariş üst sınırı olmadan toplanır", () => {
  const logs = [];
  for (const qty of [200, 200, 200]) {
    const total = calculateTotalShippedFromLogs(logs);
    assert.equal(validateNewShipment({
      orderQty: 1000, readyToShipQty: 600, totalShippedQty: total, shipmentQty: qty,
    }).ok, true);
    logs.push({ action_type: "shipment", shipped_qty: qty });
    if (logs.length === 2) {
      assert.equal(calculateTotalShippedFromLogs(logs), 400);
      assert.equal(calculateRemainingToShip(1000, 400), 600);
    }
  }
  assert.equal(calculateTotalShippedFromLogs(logs), 600);
  assert.equal(calculateRemainingToShip(1000, 600), 400);
  assert.equal(validateNewShipment({ orderQty: 1000, readyToShipQty: 0, totalShippedQty: 1000, shipmentQty: 50 }).ok, true);
  assert.equal(calculateRemainingToShip(1000, 1050), 0);
  assert.equal(validateNewShipment({ orderQty: 1000, readyToShipQty: 600, shipmentQty: 0 }).ok, false);
  assert.equal(validateNewShipment({ shipmentQty: -1 }).ok, false);
  assert.equal(validateNewShipment({ shipmentQty: 1.5 }).ok, false);
  logs[0].is_deleted = true;
  assert.equal(calculateTotalShippedFromLogs(logs), 400);
});

test("termin ve İstanbul tarihi mevcut davranışı korur", () => {
  assert.equal(getTodayInIstanbul(new Date("2026-12-12T21:30:00Z")), "2026-12-13");
  assert.equal(getDueInfo({ due_date: "2026-12-10", status: "Üretimde" }, "2026-12-12").label, "2 gün gecikti");
  assert.equal(getDueInfo({ due_date: "2026-12-10", status: "Sevk Edildi", is_completed: false }, "2026-12-12").label, "2 gün gecikti");
  assert.equal(getDueInfo({ due_date: "2026-12-14T00:00:00Z", is_completed: false }, "2026-12-12").label, "2 gün kaldı");
  assert.equal(getDueInfo({ due_date: "2026-12-10", is_completed: true }, "2026-12-12"), null);
  assert.equal(getDueInfo({ due_date: "2026-12-10", is_archived: true }, "2026-12-12"), null);
  for (const [date, tone] of [["2026-12-12", "danger"], ["2026-12-15", "danger"], ["2026-12-16", "warning"], ["2026-12-18", "warning"], ["2026-12-19", "success"], ["2026-12-22", "success"], ["2026-12-23", "muted"]]) {
    assert.equal(getDueInfo({ due_date: date }, "2026-12-12").tone, tone);
  }
});

test("ana fotoğraf seçilir; seçilen yuva boşsa mevcut fotoğrafa dönülür", () => {
  const record = { photo_1_path: "first", photo_2_path: "second", main_photo_slot: 2 };
  assert.equal(getMainPhotoPath(record), "second");
  assert.equal(getMainPhotoPath({ ...record, main_photo_slot: 3 }), "first");
  assert.equal(getMainPhotoPath({}), null);
});
