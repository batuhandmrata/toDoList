import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateRemainingToShip,
  calculateTotalShippedFromLogs,
  normalizeProductionStatus,
  validateNewShipment,
  validateStageQuantities,
} from "./production.js";
import { getDueInfo, getTodayInIstanbul } from "./dates.js";

test("sipariş ve numune eski durumları kendi akışlarına göre gösterilir", () => {
  assert.equal(normalizeProductionStatus({ status: "Paketleme" }).status, "Üretimde");
  assert.equal(normalizeProductionStatus({ status: "Paketleme" }, "samples").status, "Paketlemede");
  assert.equal(normalizeProductionStatus({ status: "Tamamlandı" }, "samples").status, "Üretim Tamamlandı");
  assert.equal(normalizeProductionStatus({ status: "Boyanıyor" }).status, "Boyada");
});

test("üretim adetleri sıralı ve sipariş sınırları içinde olmalı", () => {
  const valid = { orderQty: 1000, producedQty: 1000, paintedQty: 800, readyToShipQty: 600, shippedQty: 400 };
  assert.equal(validateStageQuantities(valid).ok, true);
  for (const change of [
    { producedQty: -1 }, { producedQty: 1001 }, { producedQty: 1.5 },
    { paintedQty: 1001 }, { readyToShipQty: 801 }, { readyToShipQty: 399 },
    { readyToShipQty: "" },
  ]) {
    assert.equal(validateStageQuantities({ ...valid, ...change }).ok, false);
  }
});

test("kısmi sevkiyatlar kayıtlardan toplanır ve sınırları aşamaz", () => {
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
  assert.equal(validateNewShipment({ orderQty: 1000, readyToShipQty: 600, totalShippedQty: 600, shipmentQty: 1 }).ok, false);
  assert.equal(validateNewShipment({ orderQty: 1000, readyToShipQty: 1200, totalShippedQty: 900, shipmentQty: 101 }).ok, false);
  assert.equal(validateNewShipment({ orderQty: 1000, readyToShipQty: 600, shipmentQty: 0 }).ok, false);
  logs[0].is_deleted = true;
  assert.equal(calculateTotalShippedFromLogs(logs), 400);
});

test("termin ve İstanbul tarihi mevcut davranışı korur", () => {
  assert.equal(getTodayInIstanbul(new Date("2026-12-12T21:30:00Z")), "2026-12-13");
  assert.equal(getDueInfo({ due_date: "2026-12-10", status: "Üretimde" }, "2026-12-12").label, "2 gün gecikti");
  assert.equal(getDueInfo({ due_date: "2026-12-01", status: "Sevk Edildi" }, "2026-12-12"), null);
});
