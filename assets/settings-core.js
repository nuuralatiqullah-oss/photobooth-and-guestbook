// ============================================================
// settings-core.js — booth settings (shared by the booth and
// settings.html) + all guest-facing text in Malay and English.
//
// Where settings come from (later wins):
//   1. DEFAULTS below (built from assets/config.js)
//   2. the last copy cached on this device (works offline)
//   3. public.booth_settings in Supabase (edited on settings.html)
//
// Exposes window.BoothSettings.
// ============================================================
(function () {
  "use strict";

  const cfg = window;
  const CACHE_KEY = "booth-settings-v1";
  const TABLE = "booth_settings";

  const DEFAULTS = {
    // general
    language: "both",              // "both" | "ms" | "en"
    title: "",                     // blank = event name from Event Settings
    photo_enabled: true,
    video_enabled: true,
    idle_seconds: Number(cfg.IDLE_RESET_SECONDS) || 60,
    done_seconds: 8,

    // photo strip
    strip_use_event_captions: true, // use the disposable-camera Event Settings captions
    strip_line1: cfg.STRIP_LINE1 || "",
    strip_line2: cfg.STRIP_LINE2 || "",
    strip_line3: cfg.STRIP_LINE3 || "",
    strip_date_mode: cfg.STRIP_DATE === false ? "hidden" : (cfg.STRIP_DATE ? "custom" : "today"), // today | custom | hidden
    strip_date_custom: typeof cfg.STRIP_DATE === "string" ? cfg.STRIP_DATE : "",
    strip_theme: "cream",           // see STRIP_THEMES
    strip_font: "Caveat",           // see STRIP_FONTS
    photo_counts: [1, 2, 3, 4],
    photo_countdown: Number(cfg.PHOTO_COUNTDOWN_SECONDS) || 3,
    shot_delay: 1.3,                // seconds between shots
    mirror: cfg.MIRROR_CAMERA !== false,
    photo_preview: true,            // show Retake/Print screen before printing
    print_copies: 1,
    photo_qr: true,                 // QR code so guests can download their strip
    qr_seconds: 30,                 // how long the QR stays on screen

    // video
    video_max_seconds: Number(cfg.VIDEO_MAX_SECONDS) || 30,
    video_countdown: 3,
    video_quality: "720",           // "720" | "480"

    // printer
    print_width_dots: Number(cfg.PRINT_WIDTH_DOTS) || 576,
    print_rotation: Number(cfg.PRINT_ROTATION_DEGREES) || 0,
    print_feed_lines: Number(cfg.PRINT_FEED_LINES) || 4,
    print_auto_cut: cfg.PRINT_AUTO_CUT !== false,
  };

  const STRIP_THEMES = {
    cream: { label: "Cream & gold", bg: "#faf5ea", main: "#3a2a1e", soft: "#8a7358" },
    white: { label: "Clean white", bg: "#ffffff", main: "#222222", soft: "#777777" },
    blush: { label: "Blush pink", bg: "#f7e6e4", main: "#6b3a3a", soft: "#a0706b" },
    sage:  { label: "Sage green", bg: "#e8eee3", main: "#34452f", soft: "#6f8466" },
    black: { label: "Classic black", bg: "#161616", main: "#ffffff", soft: "#c9b48a" },
  };

  const STRIP_FONTS = {
    "Caveat": { label: "Handwritten (Caveat)", css: "'Caveat', cursive", weights: [600, 700] },
    "Great Vibes": { label: "Script (Great Vibes)", css: "'Great Vibes', cursive", weights: [400, 400], scale: 1.3 },
    "Playfair Display": { label: "Elegant serif (Playfair)", css: "'Playfair Display', serif", weights: [400, 600], scale: 0.85 },
    "Poppins": { label: "Modern (Poppins)", css: "'Poppins', sans-serif", weights: [400, 600], scale: 0.8 },
  };

  // ---------------------------------------------------------------
  // guest-facing text. `both` is optional — if missing, "both" mode
  // shows "Malay · English".
  // ---------------------------------------------------------------
  const TEXT = {
    "home.sub":        { ms: "Pilih satu", en: "Choose one" },
    "home.photo":      { ms: "Foto", en: "Photo", both: "Photo" },
    "home.photo.hint": { ms: "Ambil gambar & print", en: "Take photos & print" },
    "home.video":      { ms: "Video", en: "Video", both: "Video" },
    "home.video.hint": { ms: "Rakam ucapan", en: "Record a message" },
    "back":            { ms: "Kembali", en: "Back", both: "Kembali" },

    "count.h":         { ms: "Berapa keping gambar?", en: "How many photos?", both: "Berapa keping gambar?" },
    "count.s":         { ms: "Pilih bilangan gambar untuk strip anda", en: "Choose how many photos go on your strip", both: "How many photos on your strip?" },
    "count.n1":        { ms: "1 gambar", en: "1 photo", both: "1 gambar" },
    "count.n":         { ms: "{n} gambar", en: "{n} photos", both: "{n} gambar" },

    "cam.ready":       { ms: "Bersedia…", en: "Get ready!" },
    "cam.shot":        { ms: "Gambar {i} / {n}", en: "Photo {i} of {n}" },
    "cam.smile":       { ms: "Senyum!", en: "Smile!" },
    "cam.err.h":       { ms: "Kamera tak dapat dibuka", en: "Couldn't open the camera", both: "Kamera tak dapat dibuka" },
    "cam.err.perm":    { ms: "Kebenaran kamera/mikrofon ditolak. Buka tetapan Chrome → Site settings dan benarkan Camera & Microphone.", en: "Camera/microphone permission was blocked. Open Chrome → Site settings and allow Camera & Microphone." },
    "cam.err.none":    { ms: "Tiada kamera dijumpai pada peranti ini.", en: "No camera found on this device." },
    "cam.err.rec":     { ms: "Browser ini tak boleh rakam video. Guna Chrome terkini.", en: "This browser can't record video. Use the latest Chrome." },

    "rec.ready":       { ms: "Sedia? Maksimum {s} saat", en: "Ready? Up to {s} seconds" },
    "rec.start":       { ms: "Mula rakam", en: "Start recording", both: "Mula rakam · Start" },
    "rec.in":          { ms: "Rakaman bermula dalam…", en: "Recording in…" },
    "rec.stop":        { ms: "Berhenti", en: "Stop", both: "Stop" },

    "review.h":        { ms: "Cantik! 😍", en: "Looking good! 😍", both: "Cantik! 😍" },
    "review.s":        { ms: "Nak print?", en: "Print it?", both: "Looking good! Print it?" },
    "print":           { ms: "Print", en: "Print", both: "Print" },
    "retake":          { ms: "Ambil semula", en: "Retake" },
    "cancel":          { ms: "Batal", en: "Cancel" },

    "vreview.h":       { ms: "Tonton semula", en: "Watch it back" },
    "vreview.s":       { ms: "Puas hati dengan ucapan anda?", en: "Happy with your message?", both: "Happy with your message?" },
    "vretake":         { ms: "Rakam semula", en: "Retake" },
    "vsave":           { ms: "Hantar", en: "Save" },

    "busy.prep":       { ms: "Sedang sediakan gambar…", en: "Preparing your strip…" },
    "busy.print.h":    { ms: "Sedang print…", en: "Printing…", both: "Sedang print…" },
    "busy.print.s":    { ms: "Tunggu sekejap 📸", en: "Just a moment 📸", both: "Printing your strip 📸" },
    "print.done.h":    { ms: "Siap! Ambil gambar anda", en: "Done! Grab your strip", both: "Siap! Ambil gambar anda" },
    "print.done.s":    { ms: "Gambar anda ada di printer 🤍", en: "Your strip is at the printer 🤍", both: "Done! Grab your strip from the printer 🤍" },
    "print.err.h":     { ms: "Alamak, tak dapat print", en: "Oops, couldn't print", both: "Alamak, tak dapat print" },
    "print.err.s":     { ms: "Jangan risau — gambar anda dah disimpan.", en: "Don't worry — your photo is saved." },
    "print.noprinter": { ms: "Printer belum disambung. Minta tuan rumah sambungkan printer.", en: "The printer isn't connected. Please ask the host." },
    "try.again":       { ms: "Cuba lagi", en: "Try again" },
    "qr.wait":         { ms: "Menyediakan kod QR…", en: "Preparing QR code…" },
    "qr.offline":      { ms: "Menunggu internet…", en: "Waiting for internet…" },
    "qr.scan":         { ms: "Imbas untuk muat turun", en: "Scan to download" },
    "qr.sub":          { ms: "Simpan strip anda dalam telefon 📱", en: "Save your strip to your phone 📱", both: "Save your strip to your phone 📱" },
    "print.err.qr":    { ms: "Jangan risau — imbas kod QR untuk muat turun gambar anda.", en: "Don't worry — scan the QR code to download your photo." },
    "print.noprinter.qr": { ms: "Printer tak bersambung", en: "The printer isn't connected", both: "Printer tak bersambung · Printer not connected" },
    "done":            { ms: "Selesai", en: "Done" },

    "video.done.h":    { ms: "Terima kasih!", en: "Thank you!", both: "Terima kasih!" },
    "video.done.s":    { ms: "Ucapan anda dah disimpan untuk pengantin 🤍", en: "Your message has been saved for the couple 🤍" },
    "video.save.err":  { ms: "Tak dapat simpan video", en: "Couldn't save the video" },
    "done.back":       { ms: "Kembali ke menu dalam {s}s", en: "Back to menu in {s}s" },

    "st.printer.ok":   { ms: "Printer sedia", en: "Printer ready" },
    "st.printer.no":   { ms: "Printer belum disambung", en: "Printer not connected" },
    "st.up.ok":        { ms: "Semua dah upload", en: "All uploaded" },
    "st.up.wait":      { ms: "{n} menunggu upload", en: "{n} waiting to upload" },
    "st.up.off":       { ms: "Offline — {n} disimpan di tablet", en: "Offline — {n} saved on tablet" },
  };

  function fill(s, vars) {
    return vars ? s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? vars[k] : "")) : s;
  }

  function makeT(lang) {
    return function t(key, vars) {
      const e = TEXT[key];
      if (!e) return key;
      if (lang === "ms") return fill(e.ms, vars);
      if (lang === "en") return fill(e.en, vars);
      if (e.both) return fill(e.both, vars);
      return e.ms === e.en ? fill(e.ms, vars) : `${fill(e.ms, vars)} · ${fill(e.en, vars)}`;
    };
  }

  // ---------------------------------------------------------------
  function sanitize(s) {
    const out = { ...DEFAULTS, ...(s || {}) };
    if (!["both", "ms", "en"].includes(out.language)) out.language = "both";
    if (!STRIP_THEMES[out.strip_theme]) out.strip_theme = DEFAULTS.strip_theme;
    if (!STRIP_FONTS[out.strip_font]) out.strip_font = DEFAULTS.strip_font;
    let counts = Array.isArray(out.photo_counts) ? out.photo_counts.map(Number).filter((n) => n >= 1 && n <= 4) : [];
    counts = [...new Set(counts)].sort();
    out.photo_counts = counts.length ? counts : [1, 2, 3, 4];
    const clamp = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
    out.photo_countdown = clamp(out.photo_countdown, 1, 10, 3);
    out.shot_delay = clamp(out.shot_delay, 0.5, 5, 1.3);
    out.print_copies = Math.round(clamp(out.print_copies, 1, 5, 1));
    out.qr_seconds = Math.round(clamp(out.qr_seconds, 10, 180, 30));
    out.photo_qr = out.photo_qr !== false;
    out.video_max_seconds = Math.round(clamp(out.video_max_seconds, 5, 60, 30));
    out.video_countdown = Math.round(clamp(out.video_countdown, 0, 10, 3));
    out.idle_seconds = Math.round(clamp(out.idle_seconds, 20, 600, 60));
    out.done_seconds = Math.round(clamp(out.done_seconds, 3, 60, 8));
    out.print_width_dots = [384, 576].includes(Number(out.print_width_dots)) ? Number(out.print_width_dots) : 576;
    out.print_rotation = [0, 90, 180, 270].includes(Number(out.print_rotation)) ? Number(out.print_rotation) : 0;
    out.print_feed_lines = Math.round(clamp(out.print_feed_lines, 0, 12, 4));
    if (!["720", "480"].includes(String(out.video_quality))) out.video_quality = "720";
    out.video_quality = String(out.video_quality);
    if (!["today", "custom", "hidden"].includes(out.strip_date_mode)) out.strip_date_mode = "today";
    if (!out.photo_enabled && !out.video_enabled) out.photo_enabled = out.video_enabled = true;
    return out;
  }

  function readCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch (e) { return null; }
  }
  function writeCache(s) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(s)); } catch (e) { /* ignore */ }
  }

  // Returns { settings, updatedAt, fromServer, error }
  async function fetchFromServer(supabase) {
    try {
      const { data, error } = await supabase.from(TABLE).select("settings, updated_at").eq("id", "default").maybeSingle();
      if (error) return { error };
      if (!data) return { settings: null };
      return { settings: data.settings || {}, updatedAt: data.updated_at };
    } catch (e) {
      return { error: e };
    }
  }

  async function saveToServer(supabase, settings) {
    const clean = sanitize(settings);
    const { error } = await supabase.from(TABLE).upsert({ id: "default", settings: clean, updated_at: new Date().toISOString() });
    if (error) throw error;
    writeCache(clean);
    return clean;
  }

  function formatDate(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getDate())} . ${p(d.getMonth() + 1)} . ${d.getFullYear()}`;
  }

  // Footer lines + date for the strip, given settings and the Event
  // Settings row (caption_line1..3) from the disposable-camera app.
  function stripText(s, eventRow) {
    let lines = [s.strip_line1, s.strip_line2, s.strip_line3];
    if (s.strip_use_event_captions && eventRow) {
      lines = [eventRow.caption_line1 || "", eventRow.caption_line2 || "", eventRow.caption_line3 || ""];
    }
    let date = "";
    if (s.strip_date_mode === "today") date = formatDate(new Date());
    else if (s.strip_date_mode === "custom") date = (s.strip_date_custom || "").trim();
    return { lines, date };
  }

  function stripStyle(s) {
    return { theme: STRIP_THEMES[s.strip_theme], font: STRIP_FONTS[s.strip_font] };
  }

  window.BoothSettings = {
    DEFAULTS, STRIP_THEMES, STRIP_FONTS, TEXT,
    sanitize, makeT, readCache, writeCache, fetchFromServer, saveToServer,
    stripText, stripStyle, formatDate,
    initial() { return sanitize(readCache()); },
  };
})();
