export function getMainPhotoPath(record) {
  const slots = [1, 2, 3];
  const slot = slots.includes(record.main_photo_slot) && record[`photo_${record.main_photo_slot}_path`]
    ? record.main_photo_slot
    : slots.find((item) => record[`photo_${item}_path`]);
  return slot ? record[`photo_${slot}_path`] : null;
}

export async function compressImage(file, options = {}) {
  if (!file.type.startsWith("image/")) {
    throw new Error("Seçilen dosya bir resim değil.");
  }
  if (file.type === "image/gif" || file.type === "image/svg+xml") {
    throw new Error("GIF veya SVG dosyaları yüklenemez.");
  }
  if (file.size > 25 * 1024 * 1024) {
    throw new Error("Fotoğraf dosyası 25 MB'tan büyük olamaz.");
  }

  const maxSide = options.maxSide || 1280;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  let quality = 0.78;
  let blob = await canvasToBlob(canvas, quality);
  while (blob.size > 500 * 1024 && quality > 0.45) {
    quality -= 0.08;
    blob = await canvasToBlob(canvas, quality);
  }

  if (!blob) {
    throw new Error("Fotoğraf işlendi ancak uygun format oluşturulamadı.");
  }

  return new File([blob], "optimized.webp", {
    type: "image/webp",
    lastModified: Date.now(),
  });
}

function canvasToBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Fotoğraf sıkıştırılamadı."));
      },
      "image/webp",
      quality
    );
  });
}
