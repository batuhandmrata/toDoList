import { useEffect, useEffectEvent } from "react";

const REFRESH_INTERVAL_MS = 30_000;

export function startAutoRefresh(refresh, browserWindow, browserDocument) {
  let active = true;
  let running = false;

  function checkForUpdates() {
    if (!active || running || browserDocument.visibilityState === "hidden") return;
    running = true;
    Promise.resolve()
      .then(() => active && refresh(() => active))
      .catch((error) => console.error("Otomatik güncelleme başarısız:", error))
      .finally(() => { running = false; });
  }

  checkForUpdates();
  const timer = browserWindow.setInterval(checkForUpdates, REFRESH_INTERVAL_MS);
  browserWindow.addEventListener("focus", checkForUpdates);
  browserDocument.addEventListener("visibilitychange", checkForUpdates);

  return () => {
    active = false;
    browserWindow.clearInterval(timer);
    browserWindow.removeEventListener("focus", checkForUpdates);
    browserDocument.removeEventListener("visibilitychange", checkForUpdates);
  };
}

export default function useAutoRefresh(refresh, enabled = true) {
  const refreshLatest = useEffectEvent(refresh);

  useEffect(() => {
    if (!enabled) return undefined;
    return startAutoRefresh((isActive) => refreshLatest(isActive), window, document);
  }, [enabled]);
}
