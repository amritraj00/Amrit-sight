// Supabase Client Configuration for ClassSight
const SUPABASE_URL = "https://mmndqacxhwihovimmkft.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_RpMDDfKgnK2GV-AMBJoB8w_EFwlyqi4";

// Initialize client if library is loaded
if (window.supabase) {
  window.supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  console.log("Supabase Client initialized successfully.");
} else {
  console.error("Supabase JS library not loaded. Make sure to include @supabase/supabase-js CDN first.");
}
