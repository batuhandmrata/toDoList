export const BACKUP_TABLES = Object.freeze([
  "orders",
  "samples",
  "production_logs",
  "order_materials",
  "sample_materials",
  "record_attachments",
]);

export const BACKUP_BUCKETS = Object.freeze([
  "mod-display-products",
  "mod-display-documents",
]);

export function isBackupObjectPath(path) {
  return typeof path === "string" && path.length > 0 && path.length <= 2048 &&
    !/[\\?#%]/.test(path) &&
    ![...path].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
    path.split("/").every((part) => part && part !== "." && part !== "..");
}
