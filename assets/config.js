// ============================================================
// CONFIG — Photobooth & Video Guestbook
// ============================================================
// Uses the SAME Supabase project as the disposable-camera app.
// (Supabase Dashboard -> Settings -> API gives you these two values.
// The anon key is meant to be public — it's safe in a web page; what
// it can do is limited by the policies in supabase-booth.sql.)
// ============================================================

window.SUPABASE_URL = "https://wudqimkxqsylvakiuwuz.supabase.co";
window.SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind1ZHFpbWt4cXN5bHZha2l1d3V6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY2NzgyODIsImV4cCI6MjEwMjI1NDI4Mn0.LSqhbEF5nGdylSoJwGmKySZSGioHVhTZZcbqEEbCQns";

// Storage bucket created by supabase-booth.sql.
window.BOOTH_BUCKET = "booth-media";

// ---- Photo strip footer ------------------------------------------
// By default the footer uses the caption lines you already set in the
// disposable-camera admin page ("⚙️ Event Settings", stored in
// public.event_settings), so both apps print the same names.
// Anything you type here OVERRIDES those. A "♥" draws as a small heart.
// e.g. "wedding of" / "Atiq ♥ Anis" / "#AtiqGotHisAnis"
window.STRIP_LINE1 = "";
window.STRIP_LINE2 = "";
window.STRIP_LINE3 = "";

// Adds the date under the footer text, e.g. "26 . 09 . 2026".
// Leave blank ("") to use the date of the day the photo is taken,
// or set a fixed date string, or set to false to hide it.
window.STRIP_DATE = "";

// ---- Video guestbook ---------------------------------------------
window.VIDEO_MAX_SECONDS = 30;
window.VIDEO_WIDTH = 1280;   // 720p
window.VIDEO_HEIGHT = 720;
// ~2.5 Mbps video -> a full 30s clip is roughly 9-10 MB.
window.VIDEO_BITS_PER_SECOND = 2500000;

// ---- Photobooth --------------------------------------------------
window.PHOTO_COUNTDOWN_SECONDS = 3;
// Show the camera like a mirror AND save the photo mirrored, so guests
// get exactly what they saw on screen. Set false for "true" orientation.
window.MIRROR_CAMERA = true;

// ---- Receipt printer (same Citizen CT-S310II as the print kiosk) ----
window.PRINT_WIDTH_DOTS = 576;      // 80mm paper. Use 384 for a 58mm printer.
window.PRINT_FEED_LINES = 4;        // blank feed before the cutter fires
window.PRINT_AUTO_CUT = true;
window.PRINT_ROTATION_DEGREES = 0;  // 0 | 90 | 180 | 270 if a print comes out rotated

// Seconds of no touches on any screen before the booth returns home.
window.IDLE_RESET_SECONDS = 60;

// Public bucket for photo strips that guests download via QR code
// (created by supabase-booth.sql).
window.SHARE_BUCKET = "booth-share";
