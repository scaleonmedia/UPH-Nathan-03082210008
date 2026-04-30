// ==================== SUPABASE CONFIG ====================
const SUPABASE_CONFIG = {
  URL: "https://ptbomzwrpuossablhjbh.supabase.co",
  ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB0Ym9tendycHVvc3NhYmxoamJoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU3ODUyNjQsImV4cCI6MjA5MTM2MTI2NH0.O20zTM6sXGRYiaYOAdsF1u7sM-dFYu_JvMRMeT4eRhA",
};

let supabaseClient = null;

try {
  if (window.supabase) {
    supabaseClient = window.supabase.createClient(SUPABASE_CONFIG.URL, SUPABASE_CONFIG.ANON_KEY);
    console.log("✅ Supabase client initialized");
  }
} catch (e) {
  console.warn("⚠️ Supabase init failed:", e);
}

const handleSupabaseError = (error, context = "") => {
  console.error(`❌ Supabase error [${context}]:`, error);
  const errorMessages = {
    PGRST116: "Data tidak ditemukan",
    23505: "Data duplikat",
    "42P01": "Tabel tidak ditemukan",
  };
  return {
    success: false,
    error: errorMessages[error.code] || error.message || "Kesalahan database",
    code: error.code,
  };
};

window.SupabaseConfig = {
  client: supabaseClient,
  handleError: handleSupabaseError,
};

console.log("✅ Supabase config loaded");
