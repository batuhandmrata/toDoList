import { supabase, supabaseConfigError } from "../supabaseClient";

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

export const PRODUCTION_STATUSES = [
  "Bekliyor",
  "Üretimde",
  "Boyada",
  "Paketlemede",
  "Sevke Hazır",
  "Tamamlandı",
];

function getRecordConfig(type) {
  const config = RECORD_TYPES[type];
  if (!config) {
    throw new Error("Geçersiz kayıt türü.");
  }
  return config;
}

async function getAuthenticatedClient() {
  if (!supabase) {
    throw new Error(supabaseConfigError || "Supabase bağlantısı yapılandırılmamış.");
  }

  const { data, error } = await supabase.auth.getSession();
  if (error) {
    throw new Error(`Oturum doğrulanamadı: ${error.message}`);
  }
  if (!data.session) {
    throw new Error("Bu işlem için giriş yapmanız gerekiyor.");
  }

  return { client: supabase, session: data.session };
}

function getDatabaseError(error, fallback) {
  if (error.code === "42501") {
    return new Error(
      `${fallback} RLS veya veritabanı yetkisi işlemi engelledi; authenticated politikalarını kontrol edin.`
    );
  }
  if (error.code === "23503") {
    return new Error(`${fallback} İlişkili kayıt bulunamadı.`);
  }
  if (error.code === "23514") {
    return new Error(`${fallback} Veritabanı doğrulama kuralı işlemi reddetti.`);
  }
  if (error.code === "42703" || error.code === "PGRST204") {
    return new Error(`${fallback} Beklenen bir veritabanı kolonu bulunamadı.`);
  }

  return new Error(error.message ? `${fallback} ${error.message}` : fallback);
}

async function unwrap(query, fallback) {
  const { data, error } = await query;
  if (error) {
    throw getDatabaseError(error, fallback);
  }
  return data;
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

  return { orders, samples };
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
    status: values.status || PRODUCTION_STATUSES[0],
  };

  if (type === "orders") {
    payload.order_date = values.order_date || null;
  }

  return payload;
}

export async function createRecord(type, values) {
  const { client } = await getAuthenticatedClient();
  const config = getRecordConfig(type);
  const timestamp = new Date().toISOString();
  const payload = {
    ...createRecordPayload(type, values),
    is_completed: false,
    is_archived: false,
    created_at: timestamp,
    updated_at: timestamp,
  };

  return unwrap(
    client.from(config.table).insert(payload).select("*").single(),
    `${config.label} kaydedilemedi.`
  );
}

export async function updateRecord(type, id, values) {
  const { client } = await getAuthenticatedClient();
  const config = getRecordConfig(type);
  const payload = {
    ...createRecordPayload(type, values),
    updated_at: new Date().toISOString(),
  };

  return unwrap(
    client.from(config.table).update(payload).eq("id", id).select("*").single(),
    `${config.label} güncellenemedi.`
  );
}

export async function updateRecordFlags(type, id, flags) {
  const { client } = await getAuthenticatedClient();
  const config = getRecordConfig(type);
  const payload = { updated_at: new Date().toISOString() };

  for (const flag of ["is_completed", "is_archived"]) {
    if (typeof flags[flag] === "boolean") {
      payload[flag] = flags[flag];
    }
  }

  if (Object.keys(payload).length === 1) {
    throw new Error("Güncellenecek bir kayıt durumu seçilmedi.");
  }

  return unwrap(
    client.from(config.table).update(payload).eq("id", id).select("*").single(),
    `${config.label} durumu güncellenemedi.`
  );
}

export async function loadProductionLogs(type, recordId) {
  const { client } = await getAuthenticatedClient();
  getRecordConfig(type);
  const foreignKey = type === "orders" ? "order_id" : "sample_id";

  return unwrap(
    client
      .from("production_logs")
      .select("*")
      .eq(foreignKey, recordId)
      .order("created_at", { ascending: false }),
    "Üretim geçmişi yüklenemedi."
  );
}

export async function createProductionLog(type, recordId, description, authorId) {
  const { client } = await getAuthenticatedClient();
  const config = getRecordConfig(type);
  const foreignKey = type === "orders" ? "order_id" : "sample_id";
  const text = String(description ?? "").trim();
  const createdAt = new Date().toISOString();

  if (!text) {
    throw new Error("Üretim geçmişi açıklaması boş olamaz.");
  }
  if (!authorId) {
    throw new Error("Oturum açmış kullanıcının kimliği bulunamadı.");
  }

  const payload = {
    [foreignKey]: recordId,
    description: text,
    author_id: authorId,
    created_at: createdAt,
  };

  return unwrap(
    client.from("production_logs").insert(payload).select("*").single(),
    `${config.label} üretim kaydı eklenemedi.`
  );
}

export async function updateProductionLog(logId, description) {
  const { client } = await getAuthenticatedClient();
  const text = String(description ?? "").trim();
  if (!text) {
    throw new Error("Üretim geçmişi açıklaması boş olamaz.");
  }

  return unwrap(
    client
      .from("production_logs")
      .update({ description: text })
      .eq("id", logId)
      .select("*")
      .single(),
    "Üretim geçmişi güncellenemedi."
  );
}
