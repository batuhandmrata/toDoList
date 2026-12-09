export const supabaseConfig = Object.freeze({
  url: import.meta.env.SUPABASE_URL,
  anonKey: import.meta.env.SUPABASE_ANON_KEY,
});

export const isSupabaseConfigured = Boolean(
  supabaseConfig.url && supabaseConfig.anonKey
);
