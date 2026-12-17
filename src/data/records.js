import { supabase, supabaseConfigError } from "../supabaseClient";
import {
  normalizeProductionStatus,
  ORDER_STAGES,
  PRODUCTION_STATUSES,
  SAMPLE_STATUSES,
} from "../utils/production";

export {
  normalizeProductionStatus,
  PRODUCTION_STATUSES,
  SAMPLE_STATUSES,
};

export const RECORD_TYPES = {
  orders: {
    label: "Sipariş",
    pluralLabel: "Siparişler",
    nameField: "order_name",
    nameLabel: "Sipariş adı",
    table: "orders",
  },
  samples: {
    label: "Numune",
    pluralLabel: "Numuneler",
    nameField: "product_name",
    nameLabel: "Ürün adı",
    table: "samples",
  },
};

export const STORAGE_BUCKET = "mod-display-products";

function getRecordConfig(type) {
  const config = RECORD_TYPES[type];
  if (!config) throw new Error("Geçersiz kayıt türü.");
  return config;
}

async function getAuthenticatedClient() {
  if (!supabase) {
    throw new Error(supabaseConfigError || "Supabase bağlantısı yapılandırılmamış.");
  }

  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error(`Oturum doğrulanamadı: ${error.message}`);
  if (!data.session) throw new Error("Bu işlem için giriş yapmanız gerekiyor.");
  return { client: supabase, session: data.session };
}

function getDatabaseError(error, fallback) {
  console.error("Supabase database error:", {
    code: error?.code,
    message: error?.message,
    details: error?.details,
    hint: error?.hint,
  });
  if (error?.code === "42501") {
    return new Error(`${fallback} Oturum yetkisi veya RLS politikası işlemi engelledi.`);
  }
  if (error?.code === "42P01") {
    return new Error(`${fallback} record_attachments tablosu mevcut değil. Supabase migration'ı uygulanmalı.`);
  }
  if (error?.code === "PGRST205") {
    return new Error(`${fallback} Supabase bu tabloyu göremiyor. Migration uygulanmalı veya schema cache yenilenmeli.`);
  }
  if (error?.code === "23503") {
    return new Error(`${fallback} İlişkili kayıt bulunamadı.`);
  }
  if (error?.code === "23514") {
    if (error.message && !error.message.includes("check constraint")) {
      return new Error(`${fallback} ${error.message}`);
    }
    return new Error(`${fallback} Veritabanı doğrulama kuralı işlemi reddetti.`);
  }
  if (error?.code === "23505") {
    return new Error(`${fallback} Dosya yolu zaten kullanılıyor. Tekrar deneyin.`);
  }
  if (error?.code === "42703" || error?.code === "PGRST204") {
    return new Error(
      `${fallback} Gerekli tablo alanı veya migration uygulanmamış olabilir. Supabase migration SQL dosyasını uygulayın.`
    );
  }
  if (error?.message) return new Error(`${fallback} ${error.message}`);
  return new Error(fallback);
}

async function unwrap(query, fallback) {
  const { data, error } = await query;
  if (error) throw getDatabaseError(error, fallback);
  return data;
}

export async function checkPhase2Schema() {
  const { client } = await getAuthenticatedClient();
  const newColumns = [
    "package_size",
    "pallet_info",
    "completed_at",
    "photo_1_path",
    "photo_2_path",
    "photo_3_path",
    "main_photo_slot",
  ];
  const results = {};

  for (const table of ["orders", "samples"]) {
    const missing = [];
    for (const column of newColumns) {
      const { error } = await client
        .from(table)
        .select(column)
        .limit(0);
      if (error?.code === "42703" || error?.code === "PGRST204") {
        missing.push(column);
      }
    }
    results[table] = missing;
  }

  const productionColumns = [
    "is_deleted",
    "deleted_at",
    "deleted_by",
    "edited_at",
    "edited_by",
  ];
  const missingProduction = [];
  for (const column of productionColumns) {
    const { error } = await client
      .from("production_logs")
      .select(column)
      .limit(0);
    if (error?.code === "42703" || error?.code === "PGRST204") {
      missingProduction.push(column);
    }
  }
  results.production_logs = missingProduction;
  return results;
}

export async function loadRecords() {
  const { client } = await getAuthenticatedClient();
  const [orders, samples] = await Promise.all([
    unwrap(
      client.from("orders").select("*").order("due_date", {
        ascending: true,
        nullsFirst: false,
      }),
      "Siparişler yüklenemedi."
    ),
    unwrap(
      client.from("samples").select("*").order("due_date", {
        ascending: true,
        nullsFirst: false,
      }),
      "Numuneler yüklenemedi."
    ),
  ]);

  return {
    orders: orders.map((record) => normalizeProductionStatus(record, "orders")),
    samples: samples.map((record) => normalizeProductionStatus(record, "samples")),
  };
}

export async function loadLiveActivity() {
  const { client } = await getAuthenticatedClient();
  const { data, error } = await client.rpc("live_activity_feed");
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") {
      throw new Error("Canlı akış kullanılamıyor. Canlı akış veritabanı migration'ı uygulanmalı.");
    }
    throw getDatabaseError(error, "Canlı akış yüklenemedi.");
  }
  if (!Array.isArray(data)) throw new Error("Canlı akış yanıtı okunamadı.");
  return data;
}

export async function loadRecord(type, id) {
  const { client } = await getAuthenticatedClient();
  const config = getRecordConfig(type);
  const { data, error } = await client.from(config.table).select("*").eq("id", id).maybeSingle();
  if (error) throw getDatabaseError(error, "Kayıt yenilenemedi.");
  return data ? normalizeProductionStatus(data, type) : null;
}

export async function loadAttachmentCounts() {
  const { client } = await getAuthenticatedClient();
  const counts = {};
  const pageSize = 500;
  let offset = 0;
  let total;
  do {
    const { data, error, count } = await client
      .from("record_attachments")
      .select("id,order_id,sample_id", { count: "exact" })
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw getDatabaseError(error, "Dosya sayıları yenilenemedi.");
    if (!Array.isArray(data) || typeof count !== "number" || (!data.length && offset < count)) {
      throw new Error("Dosya sayıları eksiksiz yüklenemedi.");
    }
    for (const item of data) {
      const key = item.order_id ? `orders-${item.order_id}` : `samples-${item.sample_id}`;
      counts[key] = (counts[key] || 0) + 1;
    }
    offset += data.length;
    total = count;
  } while (offset < total);
  return counts;
}

function createRecordPayload(type, values) {
  const { nameField } = getRecordConfig(type);
  const quantity = Number(values.quantity);
  const customer = String(values.customer ?? "").trim();
  const name = String(values[nameField] ?? "").trim();
  if (!customer || !name || !Number.isInteger(quantity) || quantity < 1) {
    throw new Error("Müşteri, kayıt adı ve geçerli bir adet girin.");
  }

  const payload = {
    customer,
    [nameField]: name,
    quantity,
    color_ral: String(values.color_ral ?? "").trim() || null,
    due_date: values.due_date || null,
    notes: String(values.notes ?? "").trim() || null,
    status: values.status || "Bekliyor",
    package_size: String(values.package_size ?? "").trim() || null,
    pallet_info: String(values.pallet_info ?? "").trim() || null,
  };

  if (type === "orders") {
    payload.order_date = values.order_date || null;
  }
  if (values.source_order_id) payload.source_order_id = values.source_order_id;
  if (values.source_sample_id) payload.source_sample_id = values.source_sample_id;
  if (Object.prototype.hasOwnProperty.call(values, "photo_1_path")) {
    payload.photo_1_path = values.photo_1_path || null;
  }
  if (Object.prototype.hasOwnProperty.call(values, "photo_2_path")) {
    payload.photo_2_path = values.photo_2_path || null;
  }
  if (Object.prototype.hasOwnProperty.call(values, "photo_3_path")) {
    payload.photo_3_path = values.photo_3_path || null;
  }
  if (values.main_photo_slot) payload.main_photo_slot = values.main_photo_slot;
  return payload;
}

export async function createRecord(type, values) {
  const { client, session } = await getAuthenticatedClient();
  const config = getRecordConfig(type);
  const timestamp = new Date().toISOString();
  const payload = {
    ...createRecordPayload(type, values),
    is_completed: false,
    is_archived: false,
    completed_at: null,
    created_at: timestamp,
    updated_at: timestamp,
  };
  let recordResult = await client
    .from(config.table)
    .insert(payload)
    .select("*")
    .single();
  if (recordResult.error && ["42703", "PGRST204"].includes(recordResult.error.code)) {
    const legacyPayload = { ...payload };
    delete legacyPayload.package_size;
    delete legacyPayload.pallet_info;
    delete legacyPayload.source_order_id;
    delete legacyPayload.source_sample_id;
    delete legacyPayload.photo_1_path;
    delete legacyPayload.photo_2_path;
    delete legacyPayload.photo_3_path;
    delete legacyPayload.main_photo_slot;
    recordResult = await client
      .from(config.table)
      .insert(legacyPayload)
      .select("*")
      .single();
  }
  if (recordResult.error) {
    throw getDatabaseError(recordResult.error, `${config.label} kaydedilemedi.`);
  }
  let record = recordResult.data;

  if (values.source_order_id || values.source_sample_id) {
    const photoUpdates = {};
    let copyFailed = false;
    for (let slot = 1; slot <= 3; slot += 1) {
      const oldPath = values[`photo_${slot}_path`];
      if (!oldPath) continue;
      try {
        const signed = await client.storage
          .from(STORAGE_BUCKET)
          .createSignedUrl(oldPath, 3600);
        if (signed.error || !signed.data?.signedUrl) {
          copyFailed = true;
          continue;
        }
        const response = await fetch(signed.data.signedUrl);
        if (!response.ok) {
          copyFailed = true;
          continue;
        }
        const blob = await response.blob();
        const newPath = `${session.user.id}/${type}/${record.id}/${slot}-${crypto.randomUUID()}.webp`;
        const uploaded = await client.storage
          .from(STORAGE_BUCKET)
          .upload(newPath, blob, {
            cacheControl: "3600",
            contentType: blob.type || "image/webp",
            upsert: false,
          });
        if (!uploaded.error) photoUpdates[`photo_${slot}_path`] = newPath;
        else copyFailed = true;
      } catch {
        copyFailed = true;
      }
    }
    if (copyFailed) {
      await client.from(config.table).delete().eq("id", record.id);
      throw new Error("Eski fotoğraf yeni siparişe güvenli şekilde kopyalanamadı.");
    }
    if (Object.keys(photoUpdates).length) {
      const selectedSlot = [1, 2, 3].find(
        (slot) => photoUpdates[`photo_${slot}_path`]
      ) || null;
      if (values.main_photo_slot && photoUpdates[`photo_${values.main_photo_slot}_path`]) {
        photoUpdates.main_photo_slot = values.main_photo_slot;
      } else if (selectedSlot) {
        photoUpdates.main_photo_slot = selectedSlot;
      } else {
        photoUpdates.main_photo_slot = null;
      }
      const copied = await client
        .from(config.table)
        .update({ ...photoUpdates, updated_at: new Date().toISOString() })
        .eq("id", record.id)
        .select("*")
        .single();
      if (!copied.error) record = copied.data;
    }
  }

  try {
    if (Array.isArray(values._materials) && values._materials.length) {
      const independentMaterials = values._materials.map((row) => ({
        ...row,
        id: null,
        is_ordered: values._resetSupplyStatus ? false : Boolean(row.is_ordered),
        is_received: values._resetSupplyStatus ? false : Boolean(row.is_received),
      }));
      await saveMaterialRows(type, record.id, independentMaterials);
    }
    if (Array.isArray(values._photos)) {
      const photoUpdates = {};
      for (let slot = 1; slot <= 3; slot += 1) {
        const file = values._photos[slot - 1];
        if (!file) continue;
        const path = await uploadRecordPhoto(type, record.id, slot, file);
        photoUpdates[`photo_${slot}_path`] = path;
      }
      if (Object.keys(photoUpdates).length) {
        photoUpdates.main_photo_slot =
          values.main_photo_slot && photoUpdates[`photo_${values.main_photo_slot}_path`]
            ? values.main_photo_slot
            : Object.keys(photoUpdates)[0]?.replace("photo_", "").replace("_path", "") * 1 || null;
        const photoResult = await client
          .from(config.table)
          .update({ ...photoUpdates, updated_at: new Date().toISOString() })
          .eq("id", record.id)
          .select("*")
          .single();
        if (photoResult.error) throw getDatabaseError(photoResult.error, "Fotoğraf bilgileri kaydedilemedi.");
        record = photoResult.data;
      }
    }
  } catch (error) {
    await client.from(config.table).delete().eq("id", record.id);
    throw error;
  }
  return normalizeProductionStatus(record, type);
}

export async function updateRecord(type, id, values) {
  const { client } = await getAuthenticatedClient();
  const config = getRecordConfig(type);
  const payload = {
    ...createRecordPayload(type, values),
    updated_at: new Date().toISOString(),
  };
  if (!Object.prototype.hasOwnProperty.call(values, "status")) {
    delete payload.status;
  }
  let recordResult = await client
    .from(config.table)
    .update(payload)
    .eq("id", id)
    .select("*")
    .single();
  if (recordResult.error && ["42703", "PGRST204"].includes(recordResult.error.code)) {
    const legacyPayload = { ...payload };
    delete legacyPayload.package_size;
    delete legacyPayload.pallet_info;
    recordResult = await client
      .from(config.table)
      .update(legacyPayload)
      .eq("id", id)
      .select("*")
      .single();
  }
  if (recordResult.error) {
    if (
      recordResult.error.code === "23514" &&
      recordResult.error.message?.includes("orders_production_qty_check")
    ) {
      throw new Error("Sipariş miktarı mevcut üretilen veya sevk edilen miktardan küçük olamaz.");
    }
    throw getDatabaseError(recordResult.error, `${config.label} güncellenemedi.`);
  }
  let record = recordResult.data;
  if (Array.isArray(values._materials)) {
    await saveMaterialRows(type, id, values._materials);
  }
  if (Array.isArray(values._photos)) {
    const photoUpdates = {};
    for (let slot = 1; slot <= 3; slot += 1) {
      const file = values._photos[slot - 1];
      if (!file) continue;
      const oldPath = record[`photo_${slot}_path`];
      const path = await uploadRecordPhoto(type, id, slot, file);
      photoUpdates[`photo_${slot}_path`] = path;
      if (oldPath) await removeStorageObject(oldPath).catch(() => null);
    }
    if (Object.keys(photoUpdates).length) {
      photoUpdates.main_photo_slot =
        values.main_photo_slot && photoUpdates[`photo_${values.main_photo_slot}_path`]
          ? values.main_photo_slot
          : record.main_photo_slot;
      const photoResult = await client
        .from(config.table)
        .update({ ...photoUpdates, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select("*")
        .single();
      if (photoResult.error) throw getDatabaseError(photoResult.error, "Fotoğraf bilgileri güncellenemedi.");
      record = photoResult.data;
    }
  }
  return normalizeProductionStatus(record, type);
}

export async function updateRecordFlags(type, id, flags) {
  const { client } = await getAuthenticatedClient();
  const config = getRecordConfig(type);
  const payload = { updated_at: new Date().toISOString() };
  for (const flag of ["is_completed", "is_archived"]) {
    if (typeof flags[flag] === "boolean") payload[flag] = flags[flag];
  }
  if (Object.keys(payload).length === 1) {
    throw new Error("Güncellenecek bir kayıt durumu seçilmedi.");
  }
  if (flags.is_completed === false) payload.completed_at = null;
  if (flags.is_completed === true) {
    payload.completed_at = new Date().toISOString();
  }

  let recordResult = await client
    .from(config.table)
    .update(payload)
    .eq("id", id)
    .select("*")
    .single();
  if (recordResult.error && ["42703", "PGRST204"].includes(recordResult.error.code)) {
    const legacyPayload = { ...payload };
    delete legacyPayload.completed_at;
    recordResult = await client
      .from(config.table)
      .update(legacyPayload)
      .eq("id", id)
      .select("*")
      .single();
  }
  if (recordResult.error) {
    console.error("Record flags update error:", {
      code: recordResult.error.code,
      message: recordResult.error.message,
      details: recordResult.error.details,
      hint: recordResult.error.hint,
      type,
      id,
      flags,
    });
    throw getDatabaseError(recordResult.error, `${config.label} durumu güncellenemedi.`);
  }
  const record = recordResult.data;
  return normalizeProductionStatus(record, type);
}

function handleRpcError(error, fallback) {
  console.error("Supabase RPC error:", {
    code: error?.code,
    message: error?.message,
    details: error?.details,
    hint: error?.hint,
  });
  if (error?.code === "23514") {
    return new Error(error.message || `${fallback} Veritabanı doğrulama kuralı reddetti.`);
  }
  if (error?.code === "PGRST202") {
    return new Error(
      `${fallback} Gerekli veritabanı fonksiyonu bulunamadı. Supabase migration dosyalarını uygulayın.`
    );
  }
  return getDatabaseError(error, fallback);
}

export async function updateRecordStatus(type, id, status) {
  const { client } = await getAuthenticatedClient();
  if (!(type === "samples" ? SAMPLE_STATUSES : PRODUCTION_STATUSES).includes(status)) {
    throw new Error("Geçersiz üretim durumu.");
  }

  const rpcResult = await client.rpc("update_record_status", {
    p_type: type,
    p_record_id: id,
    p_status: status,
  });

  if (rpcResult.error) {
    throw handleRpcError(rpcResult.error, "Üretim durumu güncellenemedi.");
  }
  if (!rpcResult.data) {
    throw new Error("Üretim durumu güncellendi ancak kayıt bilgisi alınamadı.");
  }
  return normalizeProductionStatus(rpcResult.data, type);
}

export async function setOrderStage(orderId, stage, enabled) {
  if (!ORDER_STAGES.includes(stage) || typeof enabled !== "boolean") {
    throw new Error("Geçersiz üretim aşaması.");
  }
  const { client } = await getAuthenticatedClient();
  const rpcResult = await client.rpc("set_order_stage", {
    p_order_id: orderId,
    p_stage: stage,
    p_enabled: enabled,
  });

  if (rpcResult.error) {
    throw handleRpcError(rpcResult.error, "Üretim aşaması güncellenemedi.");
  }
  if (!rpcResult.data) {
    throw new Error("Üretim aşaması güncellendi ancak kayıt bilgisi alınamadı.");
  }
  return normalizeProductionStatus(rpcResult.data);
}

export async function addOrderShipment(
  orderId,
  { shippedQty, shippedAt, note }
) {
  const { client } = await getAuthenticatedClient();
  const rpcResult = await client.rpc("add_order_shipment", {
    p_order_id: orderId,
    p_shipped_qty: shippedQty,
    p_shipped_at: shippedAt || null,
    p_note: String(note ?? "").trim(),
  });

  if (rpcResult.error) {
    throw handleRpcError(rpcResult.error, "Sevkiyat kaydı eklenemedi.");
  }
  if (!rpcResult.data?.order) {
    throw new Error("Sevkiyat kaydedildi ancak sipariş bilgisi alınamadı.");
  }
  return {
    order: normalizeProductionStatus(rpcResult.data.order),
    shipment: rpcResult.data.shipment,
  };
}

export async function softDeleteOrderShipment(logId) {
  const { client } = await getAuthenticatedClient();
  const rpcResult = await client.rpc("soft_delete_order_shipment", {
    p_log_id: logId,
  });

  if (rpcResult.error) {
    throw handleRpcError(rpcResult.error, "Sevkiyat kaydı silinemedi.");
  }
  if (!rpcResult.data) {
    throw new Error("Sevkiyat silindi ancak sipariş bilgisi alınamadı.");
  }
  return normalizeProductionStatus(rpcResult.data);
}

export async function updateOrderShipment(logId, { shippedQty, shippedAt, note }) {
  const { client } = await getAuthenticatedClient();
  const result = await client.rpc("update_order_shipment", {
    p_log_id: logId,
    p_shipped_qty: shippedQty,
    p_shipped_at: shippedAt,
    p_note: String(note ?? "").trim(),
  });
  if (result.error) throw handleRpcError(result.error, "Sevkiyat güncellenemedi.");
  if (!result.data) throw new Error("Sevkiyat güncellendi ancak sipariş bilgisi alınamadı.");
  return normalizeProductionStatus(result.data);
}

export async function loadProductionLogs(type, recordId) {
  const { client } = await getAuthenticatedClient();
  getRecordConfig(type);
  const foreignKey = type === "orders" ? "order_id" : "sample_id";
  const filtered = await client
    .from("production_logs")
    .select("*")
    .eq(foreignKey, recordId)
    .order("created_at", { ascending: false })
    .or("is_deleted.is.false,is_deleted.is.null");
  if (!filtered.error) return filtered.data;
  if (["42703", "PGRST204"].includes(filtered.error.code)) {
    return unwrap(
      client
        .from("production_logs")
        .select("*")
        .eq(foreignKey, recordId)
        .order("created_at", { ascending: false }),
      "Üretim geçmişi yüklenemedi."
    );
  }
  throw getDatabaseError(filtered.error, "Üretim geçmişi yüklenemedi.");
}

export async function createProductionLog(type, recordId, description, authorId) {
  const { client } = await getAuthenticatedClient();
  getRecordConfig(type);
  const foreignKey = type === "orders" ? "order_id" : "sample_id";
  const text = String(description ?? "").trim();
  if (!text) throw new Error("Üretim geçmişi açıklaması boş olamaz.");
  if (!authorId) throw new Error("Oturum açmış kullanıcının kimliği bulunamadı.");
  const payload = {
    [foreignKey]: recordId,
    description: text,
    author_id: authorId,
    created_at: new Date().toISOString(),
    is_deleted: false,
    action_type: "note",
  };
  const withSoftDelete = await client
    .from("production_logs")
    .insert(payload)
    .select("*")
    .single();
  if (!withSoftDelete.error) return withSoftDelete.data;
  if (["42703", "PGRST204"].includes(withSoftDelete.error.code)) {
    delete payload.is_deleted;
    delete payload.action_type;
    return unwrap(
      client.from("production_logs").insert(payload).select("*").single(),
      "Üretim kaydı eklenemedi."
    );
  }
  throw getDatabaseError(withSoftDelete.error, "Üretim kaydı eklenemedi.");
}

export async function updateProductionLog(logId, description, authorId) {
  const { client } = await getAuthenticatedClient();
  const text = String(description ?? "").trim();
  if (!text) throw new Error("Üretim geçmişi açıklaması boş olamaz.");
  const payload = {
    description: text,
    edited_at: new Date().toISOString(),
    edited_by: authorId,
  };
  const updated = await client
    .from("production_logs")
    .update(payload)
    .eq("id", logId)
    .eq("is_deleted", false)
    .select("*")
    .single();
  if (!updated.error) return updated.data;
  if (["42703", "PGRST204"].includes(updated.error.code)) {
    const legacyPayload = { description: text };
    return unwrap(
      client
      .from("production_logs")
      .update(legacyPayload)
      .eq("id", logId)
      .select("*")
      .single(),
      "Üretim geçmişi güncellenemedi."
    );
  }
  throw getDatabaseError(updated.error, "Üretim geçmişi güncellenemedi.");
}

export async function softDeleteProductionLog(logId, authorId) {
  const { client } = await getAuthenticatedClient();
  const payload = {
    is_deleted: true,
    deleted_at: new Date().toISOString(),
    deleted_by: authorId,
  };
  const result = await client
      .from("production_logs")
      .update(payload)
      .eq("id", logId)
      .select("*")
      .single();
  if (!result.error) return result.data;
  if (["42703", "PGRST204"].includes(result.error.code)) {
    throw new Error("Soft delete alanları henüz uygulanmamış. Supabase migration SQL dosyasını çalıştırın.");
  }
  throw getDatabaseError(result.error, "Üretim geçmişi silinemedi.");
}

export async function loadMaterials(type, recordId) {
  const { client } = await getAuthenticatedClient();
  const table = type === "orders" ? "order_materials" : "sample_materials";
  const foreignKey = type === "orders" ? "order_id" : "sample_id";
  return unwrap(
    client
      .from(table)
      .select("*")
      .eq(foreignKey, recordId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    "Malzeme dökümü yüklenemedi."
  );
}

export async function saveMaterialRows(type, recordId, rows) {
  const { client } = await getAuthenticatedClient();
  const table = type === "orders" ? "order_materials" : "sample_materials";
  const foreignKey = type === "orders" ? "order_id" : "sample_id";
  const cleaned = rows.map((row, index) => ({
    id: row.id,
    [foreignKey]: recordId,
    part_name: String(row.part_name ?? "").trim(),
    material_type: String(row.material_type ?? "").trim(),
    measure: String(row.measure ?? "").trim(),
    quantity: Number(row.quantity),
    sort_order: index + 1,
    ...(type === "orders" ? {
      is_ordered: Boolean(row.is_ordered),
      is_received: Boolean(row.is_received),
      is_customer_supplied: Boolean(row.is_customer_supplied),
    } : {}),
  }));

  if (cleaned.some((row) =>
    !row.part_name || !Number.isInteger(row.quantity) || row.quantity < 1
  )) {
    throw new Error("Parça adı ve pozitif tam sayı adet gereklidir.");
  }
  const existing = await unwrap(
    client.from(table).select("id").eq(foreignKey, recordId),
    "Mevcut malzeme satırları okunamadı."
  );
  const keepIds = new Set(cleaned.filter((row) => row.id).map((row) => row.id));
  const removeIds = existing
    .map((row) => row.id)
    .filter((id) => !keepIds.has(id));

  if (removeIds.length) {
    await unwrap(
      client.from(table).delete().in("id", removeIds),
      "Malzeme satırları silinemedi."
    );
  }

  for (const row of cleaned) {
    const payload = { ...row };
    delete payload.id;
    payload.updated_at = new Date().toISOString();
    if (row.id) {
      await unwrap(
        client
          .from(table)
          .update(payload)
          .eq("id", row.id)
          .select("*")
          .single(),
        "Malzeme satırı güncellenemedi."
      );
    } else {
      await unwrap(
        client.from(table).insert(payload).select("*").single(),
        "Malzeme satırı eklenemedi."
      );
    }
  }

  return loadMaterials(type, recordId);
}

export async function updateMaterialSupplyStatus(type, rowId, field, checked) {
  if (type !== "orders") {
    throw new Error("Malzeme tedarik durumu yalnızca siparişler için kullanılabilir.");
  }
  if (!["is_ordered", "is_received", "is_customer_supplied"].includes(field)) {
    throw new Error("Geçersiz malzeme tedarik alanı.");
  }

  const { client } = await getAuthenticatedClient();
  const payload = {
    [field]: Boolean(checked),
    updated_at: new Date().toISOString(),
  };
  const result = await client
    .from("order_materials")
    .update(payload)
    .eq("id", rowId)
    .select("*")
    .single();

  if (result.error) {
    if (["42703", "PGRST204"].includes(result.error.code)) {
      throw new Error(
        field === "is_customer_supplied"
          ? "Müşteri tedariki alanı bulunamadı. Supabase'de 20261212222000_customer_supplied_materials.sql migration'ını uygulayın."
          : "Sipariş verildi ve teslim alındı alanları bulunamadı. Supabase'de 20261212173000_order_material_supply_status.sql migration'ını uygulayın."
      );
    }
    throw getDatabaseError(result.error, "Malzeme tedarik durumu güncellenemedi.");
  }
  return result.data;
}

export async function deleteMaterialRow(type, rowId) {
  const { client } = await getAuthenticatedClient();
  const table = type === "orders" ? "order_materials" : "sample_materials";
  await unwrap(
    client.from(table).delete().eq("id", rowId),
    "Malzeme satırı silinemedi."
  );
}

export async function uploadRecordPhoto(type, recordId, slot, file) {
  const { client, session } = await getAuthenticatedClient();
  if (![1, 2, 3].includes(slot)) throw new Error("Fotoğraf alanı geçersiz.");
  if (!file || !["image/jpeg", "image/webp", "image/png"].includes(file.type)) {
    throw new Error("Yalnızca JPEG, PNG veya WebP fotoğraf yükleyebilirsiniz.");
  }
  if (file.size > 25 * 1024 * 1024) {
    throw new Error("Fotoğraf dosyası 25 MB'tan büyük olamaz.");
  }

  const blob = file;
  const extension = blob.type === "image/png" ? "webp" : "webp";
  const path = `${session.user.id}/${type}/${recordId}/${slot}-${crypto.randomUUID()}.${extension}`;
  const upload = await client.storage
    .from(STORAGE_BUCKET)
    .upload(path, blob, {
      cacheControl: "3600",
      contentType: "image/webp",
      upsert: false,
    });
  if (upload.error) {
    throw new Error(`Fotoğraf yüklenemedi: ${upload.error.message}`);
  }
  return path;
}

export async function removeRecordPhoto(type, recordId, slot, oldPath) {
  const { client } = await getAuthenticatedClient();
  if (oldPath) {
    const { error } = await client.storage
      .from(STORAGE_BUCKET)
      .remove([oldPath]);
    if (error) throw new Error(`Eski fotoğraf silinemedi: ${error.message}`);
  }
  const config = getRecordConfig(type);
  const column = `photo_${slot}_path`;
  await unwrap(
    client
      .from(config.table)
      .update({ [column]: null, updated_at: new Date().toISOString() })
      .eq("id", recordId),
    "Fotoğraf bilgisi güncellenemedi."
  );
}

export async function removeStorageObject(path) {
  const { client } = await getAuthenticatedClient();
  if (!path) return;
  const { error } = await client.storage
    .from(STORAGE_BUCKET)
    .remove([path]);
  if (error) throw new Error(`Eski fotoğraf silinemedi: ${error.message}`);
}

export async function savePhotoPath(type, recordId, slot, path) {
  const { client } = await getAuthenticatedClient();
  const config = getRecordConfig(type);
  await unwrap(
    client
      .from(config.table)
      .update({
        [`photo_${slot}_path`]: path,
        updated_at: new Date().toISOString(),
      })
      .eq("id", recordId)
      .select("*")
      .single(),
    "Fotoğraf kaydı güncellenemedi."
  );
}

export async function setMainPhoto(type, recordId, slot) {
  const { client } = await getAuthenticatedClient();
  const config = getRecordConfig(type);
  const record = await unwrap(
    client
      .from(config.table)
      .update({
        main_photo_slot: slot,
        updated_at: new Date().toISOString(),
      })
      .eq("id", recordId)
      .select("*")
      .single(),
    "Ana fotoğraf güncellenemedi."
  );
  return normalizeProductionStatus(record, type);
}

export async function getPhotoUrls(paths) {
  if (!supabase || !paths?.length) return {};
  const urls = {};
  await Promise.all(
    paths.filter(Boolean).map(async (path) => {
      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(path, 3600);
      if (!error && data?.signedUrl) urls[path] = data.signedUrl;
    })
  );
  return urls;
}

export const ATTACHMENT_CATEGORIES = [
  "Teknik Çizim",
  "Montaj Talimatı",
  "Ürün Görseli",
  "Müşteri Dokümanı",
  "Diğer",
];

export async function loadAttachments(type, recordId) {
  const { client } = await getAuthenticatedClient();
  const column = type === "orders" ? "order_id" : "sample_id";
  return unwrap(
    client
      .from("record_attachments")
      .select("*")
      .eq(column, recordId)
      .order("created_at", { ascending: false }),
    "Teknik dokümanlar yüklenemedi."
  );
}

export async function uploadAttachment(type, recordId, file, category) {
  const { client, session } = await getAuthenticatedClient();
  const allowedTypes = [
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
  ];
  const allowedExtensions = ["pdf", "jpg", "jpeg", "png", "webp"];
  const fileNameExtension = file.name.includes(".")
    ? file.name.split(".").pop().trim().toLocaleLowerCase("en")
    : "";
  if (
    !allowedTypes.includes(file.type) ||
    !allowedExtensions.includes(fileNameExtension)
  ) {
    throw new Error("Yalnızca PDF, JPG, JPEG, PNG veya WebP dosyası yükleyebilirsiniz.");
  }
  if (file.size === 0) {
    throw new Error("Boş dosya yüklenemez.");
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error("Dosya boyutu 20 MB'tan büyük olamaz.");
  }

  const column = type === "orders" ? "order_id" : "sample_id";
  const record = await client
    .from(type === "orders" ? "orders" : "samples")
    .select("id")
    .eq("id", recordId)
    .maybeSingle();
  if (record.error) {
    throw getDatabaseError(record.error, "İlişkili kayıt kontrol edilemedi.");
  }
  if (!record.data) {
    throw new Error("Dosyanın ekleneceği kayıt bulunamadı.");
  }

  const extension = file.name.includes(".")
    ? fileNameExtension
    : "bin";
  const storagePath = `${session.user.id}/${type}/${recordId}/${crypto.randomUUID()}.${extension}`;
  const uploaded = await client.storage
    .from("mod-display-documents")
    .upload(storagePath, file, {
      cacheControl: "3600",
      contentType: file.type,
      upsert: false,
    });
  if (uploaded.error) {
    console.error("Attachment upload failed", uploaded.error);
    if (uploaded.error.statusCode === "404" || uploaded.error.message?.toLocaleLowerCase("tr-TR").includes("bucket")) {
      throw new Error("Dosya alanı bulunamadı. Yönetici Supabase Storage migration'ını çalıştırmalıdır.");
    }
    throw new Error(`Dosya yüklenemedi: ${uploaded.error.message}`);
  }

  const payload = {
    [column]: recordId,
    file_name: file.name,
    storage_path: storagePath,
    mime_type: file.type,
    file_size: file.size,
    category: ATTACHMENT_CATEGORIES.includes(category) ? category : "Diğer",
    created_by: session.user.id,
  };

  const inserted = await client
    .from("record_attachments")
    .insert(payload)
    .select("*")
    .single();
  if (inserted.error) {
    console.error("Attachment metadata insert failed", inserted.error);
    const cleanup = await client.storage
      .from("mod-display-documents")
      .remove([storagePath]);
    if (cleanup.error) {
      console.error("Orphan attachment cleanup failed", {
        storagePath,
        error: cleanup.error,
      });
      throw new Error(
        `Dosya kaydı oluşturulamadı. Yüklenen dosya temizlenemedi: ${inserted.error.message || "bilinmeyen hata"}`
      );
    }
    throw getDatabaseError(inserted.error, "Dosya kaydı oluşturulamadı.");
  }
  return inserted.data;
}

export async function getAttachmentUrl(storagePath) {
  const { client } = await getAuthenticatedClient();
  const signed = await client.storage
    .from("mod-display-documents")
    .createSignedUrl(storagePath, 3600);
  if (signed.error) {
    throw new Error(`Dosya adresi alınamadı: ${signed.error.message}`);
  }
  if (!signed.data?.signedUrl) {
    throw new Error("Dosya adresi oluşturuldu ancak signed URL alınamadı.");
  }
  return signed.data.signedUrl;
}

export async function deleteAttachment(attachment) {
  const { client } = await getAuthenticatedClient();
  const recordId = attachment.order_id || attachment.sample_id;
  const recordType = attachment.order_id ? "orders" : "samples";
  if (!recordId || !attachment.storage_path) {
    throw new Error("Dosya yoluna ait kayıt bilgileri eksik.");
  }
  if (!attachment.storage_path.includes(`/${recordType}/${recordId}/`)) {
    throw new Error("Bu dosyanın storage yolu beklenen kayıtla eşleşmiyor.");
  }
  const removed = await client.storage
    .from("mod-display-documents")
    .remove([attachment.storage_path]);
  if (removed.error) {
    throw new Error(`Dosya Storage'dan silinemedi: ${removed.error.message}`);
  }
  const deleted = await client
    .from("record_attachments")
    .delete()
    .eq("id", attachment.id)
    .eq("storage_path", attachment.storage_path)
    .select("id");
  if (deleted.error) {
    throw getDatabaseError(deleted.error, "Dosya kaydı silinemedi.");
  }
  if (!deleted.data?.length) {
    throw new Error("Dosya kaydı bulunamadı veya silme yetkiniz yok.");
  }
}

export async function deleteRecord(type, recordId) {
  const { client } = await getAuthenticatedClient();
  const config = getRecordConfig(type);

  const record = await unwrap(
    client.from(config.table).select("*").eq("id", recordId).single(),
    "Silinecek kayıt okunamadı."
  );

  const photoPaths = [1, 2, 3]
    .map((slot) => record[`photo_${slot}_path`])
    .filter(Boolean);
  const attachments = await loadAttachments(type, recordId);
  const documentPaths = attachments.map((attachment) => attachment.storage_path).filter(Boolean);

  await unwrap(
    client.from(config.table).delete().eq("id", recordId).select("id").single(),
    "Kayıt kalıcı olarak silinemedi."
  );

  const cleanupErrors = [];
  for (const [bucket, paths] of [[STORAGE_BUCKET, photoPaths], ["mod-display-documents", documentPaths]]) {
    if (!paths.length) continue;
    const safePaths = paths.filter((path) => path.includes(`/${type}/${recordId}/`));
    if (safePaths.length !== paths.length) {
      cleanupErrors.push(`${bucket}: kayıtla eşleşmeyen dosya yolları temizlenmedi.`);
    }
    if (!safePaths.length) continue;
    try {
      const { data, error } = await client.storage.from(bucket).remove(safePaths);
      if (error) cleanupErrors.push(`${bucket}: ${error.message}`);
      else if (!data || data.length !== safePaths.length) {
        cleanupErrors.push(`${bucket}: bazı dosyaların silindiği doğrulanamadı.`);
      }
    } catch (error) {
      cleanupErrors.push(`${bucket}: ${error instanceof Error ? error.message : "dosyalar silinemedi."}`);
    }
  }
  return { cleanupErrors };
}
