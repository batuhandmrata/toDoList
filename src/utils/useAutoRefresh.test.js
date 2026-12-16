import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers";
import { startAutoRefresh } from "./useAutoRefresh.js";

function fakeBrowser() {
  const windowListeners = new Map();
  const documentListeners = new Map();
  let interval;
  const browserWindow = {
    setInterval(callback, delay) {
      assert.equal(delay, 30_000);
      interval = callback;
      return 1;
    },
    clearInterval() { interval = null; },
    addEventListener: (name, callback) => windowListeners.set(name, callback),
    removeEventListener: (name) => windowListeners.delete(name),
  };
  const browserDocument = {
    visibilityState: "visible",
    addEventListener: (name, callback) => documentListeners.set(name, callback),
    removeEventListener: (name) => documentListeners.delete(name),
  };
  return {
    browserWindow,
    browserDocument,
    tick: () => interval?.(),
    focus: () => windowListeners.get("focus")?.(),
    visibilityChange: () => documentListeners.get("visibilitychange")?.(),
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("güncelleme beklerken tekrarlanmaz; iptal edilen istek sonucu uygulanamaz", async () => {
  const browser = fakeBrowser();
  let calls = 0;
  let finish;
  let isActive;
  const stop = startAutoRefresh((check) => {
    calls += 1;
    isActive = check;
    return new Promise((resolve) => { finish = resolve; });
  }, browser.browserWindow, browser.browserDocument);
  await settle();
  browser.tick();
  browser.focus();
  await settle();
  assert.equal(calls, 1);
  stop();
  assert.equal(isActive(), false);
  finish();
  await settle();
  browser.tick();
  browser.focus();
  assert.equal(calls, 1);
});

test("gizli sekme güncellenmez; geri dönülünce hemen güncellenir", async () => {
  const browser = fakeBrowser();
  browser.browserDocument.visibilityState = "hidden";
  let calls = 0;
  const stop = startAutoRefresh(async () => { calls += 1; }, browser.browserWindow, browser.browserDocument);
  browser.tick();
  browser.focus();
  await settle();
  assert.equal(calls, 0);
  browser.browserDocument.visibilityState = "visible";
  browser.visibilityChange();
  await settle();
  assert.equal(calls, 1);
  browser.tick();
  await settle();
  assert.equal(calls, 2);
  stop();
});
