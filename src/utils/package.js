export const COVER_TYPES = ["Tam Kapak", "Normal Kapak"];
export const WAVE_QUALITIES = ["C dalga (İri)", "BC dalga (Dopel)"];

export function parsePackageInfo(value) {
  const text = String(value ?? "");
  const sizeMatch = text.match(/^(.*?)\s*(?:\|\s*Koli içi:|$)/i);
  const capacityMatch = text.match(/Koli içi:\s*(\d+)\s*adet/i);
  const coverMatch = text.match(/Kapak:\s*(Tam Kapak|Normal Kapak)/i);
  const qualityMatch = text.match(/Kalite:\s*(C dalga \(İri\)|BC dalga \(Dopel\))/i);

  return {
    package_size: text.includes("|")
      ? (sizeMatch?.[1] || "").trim()
      : text.trim(),
    package_capacity: capacityMatch?.[1] || "",
    cover_type: coverMatch?.[1] || "",
    wave_quality: qualityMatch?.[1] || "",
  };
}

export function formatPackageInfo(packageSize, packageCapacity, coverType, waveQuality) {
  const parts = [];
  const size = String(packageSize ?? "").trim();
  const capacity = Number(packageCapacity);

  if (size) parts.push(size);
  if (Number.isInteger(capacity) && capacity > 0) {
    parts.push(`Koli içi: ${capacity} adet`);
  }
  if (COVER_TYPES.includes(coverType)) parts.push(`Kapak: ${coverType}`);
  if (WAVE_QUALITIES.includes(waveQuality)) parts.push(`Kalite: ${waveQuality}`);

  return parts.join(" | ");
}
