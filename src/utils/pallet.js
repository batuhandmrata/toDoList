export const PALLET_SIZES = ["100x120", "80x120"];

export function parsePalletInfo(value) {
  const text = String(value ?? "");
  const sizeMatch = text.match(/(?:Palet:\s*)?(100\s*x\s*120|80\s*x\s*120)/i);
  const capacityMatch = text.match(/(?:1\s+palet:\s*|Palet başına\s*)[^\d]*(\d+)/i);
  const palletMatch = text.match(/(?:100\s*x\s*120|80\s*x\s*120)[^|]*\|\s*(?:1\s+palet:\s*|Palet başına\s*)?(\d+)/i);

  return {
    pallet_size: sizeMatch
      ? sizeMatch[1].replace(/\s+/g, "").toLowerCase()
      : "",
    pallet_capacity: capacityMatch?.[1] || palletMatch?.[1] || "",
  };
}

export function formatPalletInfo(palletSize, palletCapacity, quantity) {
  const size = String(palletSize ?? "").trim();
  const capacity = Number(palletCapacity);
  const orderQuantity = Number(quantity);

  if (!size && (!Number.isFinite(capacity) || capacity < 1)) return "";

  const parts = [];
  if (size) parts.push(`Palet: ${size}`);
  if (Number.isInteger(capacity) && capacity > 0) {
    parts.push(`1 palet: ${capacity} adet`);
  }
  if (
    size &&
    Number.isInteger(capacity) &&
    capacity > 0 &&
    Number.isInteger(orderQuantity) &&
    orderQuantity > 0
  ) {
    parts.push(`Toplam: ${Math.ceil(orderQuantity / capacity)} palet`);
  }
  return parts.join(" | ");
}

export function getRequiredPalletCount(quantity, palletCapacity) {
  const orderQuantity = Number(quantity);
  const capacity = Number(palletCapacity);
  if (
    !Number.isInteger(orderQuantity) ||
    orderQuantity < 1 ||
    !Number.isInteger(capacity) ||
    capacity < 1
  ) {
    return null;
  }
  return Math.ceil(orderQuantity / capacity);
}
