// ============================================================
// settings-page.js — edit booth settings (saved to
// public.booth_settings). The booth tablet picks up changes within
// a minute, or straight away when it returns to its home screen.
// ============================================================
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const BS = window.BoothSettings;
  const Strip = window.BoothStrip;
  const { preparePrint } = window.BoothPrinter;
  const form = $("form");

  let toastTimer;
  function toast(msg, ms = 3500) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), ms);
  }

  if (!window.supabase) {
    $("loginErr").textContent = "Supabase library didn't load — check the internet connection and reload.";
    $("loginErr").style.display = "block";
    return;
  }
  // ?kiosk=1 = opened from the booth tablet. Keep the login in memory only
  // (never saved on the tablet) so closing settings signs the admin out.
  const KIOSK = new URLSearchParams(location.search).get("kiosk") === "1";
  if (KIOSK) document.body.classList.add("kiosk");
  const supabase = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY,
    KIOSK ? { auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false } } : undefined);

  // ---------------------------------------------------------------
  // auth (same session as admin.html)
  // ---------------------------------------------------------------
  async function doLogin() {
    const email = $("email").value.trim(), password = $("password").value;
    $("loginErr").style.display = "none";
    if (!email || !password) return;
    $("loginBtn").disabled = true;
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      enterApp();
    } catch (e) {
      $("loginErr").textContent = e.message || "Couldn't sign in.";
      $("loginErr").style.display = "block";
    } finally {
      $("loginBtn").disabled = false;
    }
  }
  $("loginBtn").addEventListener("click", doLogin);
  $("password").addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });

  // ---------------------------------------------------------------
  // build dynamic controls
  // ---------------------------------------------------------------
  Object.entries(BS.STRIP_THEMES).forEach(([key, th]) => {
    const l = document.createElement("label");
    l.className = "swatch";
    l.innerHTML = `<input type="radio" name="strip_theme" value="${key}" /><span><i style="background:${th.bg};color:${th.main}">Aa</i>${th.label}</span>`;
    $("themeSwatches").appendChild(l);
  });
  Object.entries(BS.STRIP_FONTS).forEach(([key, f]) => {
    const o = document.createElement("option");
    o.value = key;
    o.textContent = f.label;
    $("f_font").appendChild(o);
  });

  // ---------------------------------------------------------------
  // form <-> settings object
  // ---------------------------------------------------------------
  const BOOL_RADIOS = ["strip_use_event_captions"];
  const NUM_RADIOS = ["print_copies", "print_width_dots", "print_rotation"];

  function writeForm(s) {
    for (const el of form.elements) {
      const name = el.name;
      if (!name || !(name in s)) continue;
      const v = s[name];
      if (name === "photo_counts") el.checked = v.includes(Number(el.value));
      else if (el.type === "checkbox") el.checked = !!v;
      else if (el.type === "radio") el.checked = String(v) === el.value;
      else el.value = v;
    }
    updateOutputs();
  }

  function readForm() {
    const s = {};
    const counts = [];
    for (const el of form.elements) {
      const name = el.name;
      if (!name) continue;
      if (name === "photo_counts") { if (el.checked) counts.push(Number(el.value)); continue; }
      if (el.type === "checkbox") s[name] = el.checked;
      else if (el.type === "radio") {
        if (!el.checked) continue;
        if (BOOL_RADIOS.includes(name)) s[name] = el.value === "true";
        else if (NUM_RADIOS.includes(name)) s[name] = Number(el.value);
        else s[name] = el.value;
      } else if (el.type === "range" || el.type === "number") s[name] = Number(el.value);
      else s[name] = el.value;
    }
    s.photo_counts = counts;
    return BS.sanitize(s);
  }

  const UNITS = { qr_seconds: "s", idle_seconds: "s", done_seconds: "s", photo_countdown: "s", shot_delay: "s", video_max_seconds: "s", video_countdown: "s", print_feed_lines: " lines" };
  function updateOutputs() {
    document.querySelectorAll("[data-out]").forEach((b) => {
      const el = form.elements[b.dataset.out];
      let v = el.value;
      if (b.dataset.out === "video_countdown" && Number(v) === 0) { b.textContent = "None"; return; }
      b.textContent = v + (UNITS[b.dataset.out] || "");
    });
  }

  // ---------------------------------------------------------------
  // state
  // ---------------------------------------------------------------
  let saved = BS.sanitize({});   // what's in Supabase
  let eventRow = null;

  function isDirty() { return JSON.stringify(readForm()) !== JSON.stringify(saved); }

  function refreshUi() {
    const s = readForm();
    // custom lines only editable when "Custom text" is picked
    ["strip_line1", "strip_line2", "strip_line3"].forEach((n) => { form.elements[n].disabled = s.strip_use_event_captions; });
    const ev = eventRow
      ? [eventRow.caption_line1, eventRow.caption_line2, eventRow.caption_line3].filter(Boolean).join("  /  ")
      : "";
    $("eventNote").style.display = s.strip_use_event_captions ? "" : "none";
    $("eventNote").textContent = ev
      ? `Using disposable-camera captions: ${ev}`
      : "The disposable-camera Event Settings have no caption lines yet — set them there, or choose Custom text.";
    form.elements.qr_seconds.disabled = !s.photo_qr;
    form.elements.strip_date_custom.style.display = s.strip_date_mode === "custom" ? "" : "none";

    // storage estimate
    const mbPerSec = s.video_quality === "480" ? 1.33 / 8 : 2.63 / 8; // (video + audio) Mbps -> MB/s
    const mb = s.video_max_seconds * mbPerSec;
    const fit = Math.floor(1024 / mb);
    $("storageEstimate").textContent = `A full ${s.video_max_seconds}s video ≈ ${mb.toFixed(1)} MB — about ${fit} full-length videos fit in Supabase's free 1 GB.`;

    // language sample
    const t = BS.makeT(s.language);
    $("langSample").innerHTML = "<b>Guests will see:</b>";
    [t("home.sub"), t("count.h"), t("rec.ready", { s: s.video_max_seconds }), t("print.done.h")].forEach((line) => {
      const d = document.createElement("div");
      d.textContent = "• " + line;
      $("langSample").appendChild(d);
    });

    const dirty = isDirty();
    $("dirtyNote").textContent = dirty ? "● Unsaved changes" : "✓ All changes saved";
    $("dirtyNote").classList.toggle("dirty", dirty);
    $("saveBtn").disabled = !dirty;
    $("undoBtn").disabled = !dirty;

    buildPreviewCounts(s);
    schedulePreview();
  }

  form.addEventListener("input", () => { updateOutputs(); refreshUi(); });
  form.addEventListener("change", refreshUi);

  // ---------------------------------------------------------------
  // preview
  // ---------------------------------------------------------------
  let pvCount = 3;
  function buildPreviewCounts(s) {
    if (!s.photo_counts.includes(pvCount)) pvCount = s.photo_counts[s.photo_counts.length - 1];
    const box = $("pvCounts");
    box.innerHTML = "";
    s.photo_counts.forEach((n) => {
      const l = document.createElement("label");
      l.className = "opt";
      l.innerHTML = `<input type="radio" name="pv_count" value="${n}" ${n === pvCount ? "checked" : ""}/><span>${n} photo${n > 1 ? "s" : ""}</span>`;
      l.querySelector("input").addEventListener("change", () => { pvCount = n; schedulePreview(); });
      box.appendChild(l);
    });
  }
  document.querySelectorAll('input[name="pv_mode"]').forEach((r) => r.addEventListener("change", schedulePreview));

  // simple illustrated "guests" so the preview has something to show
  function samplePhoto(i) {
    const c = document.createElement("canvas");
    c.width = 800; c.height = 600;
    const x = c.getContext("2d");
    const g = x.createLinearGradient(0, 0, 0, 600);
    g.addColorStop(0, ["#e9d3b6", "#d8c3d6", "#c9d9c5", "#e3c9b9"][i % 4]);
    g.addColorStop(1, "#7a5a3c");
    x.fillStyle = g; x.fillRect(0, 0, 800, 600);
    const off = [0, 40, -40, 20][i % 4];
    const person = (cx, skin, body) => {
      x.fillStyle = body; x.beginPath(); x.ellipse(cx, 620, 130, 190, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = skin; x.beginPath(); x.arc(cx, 300, 95, 0, Math.PI * 2); x.fill();
      x.fillStyle = "#2b1d14"; x.beginPath(); x.arc(cx - 32, 290, 9, 0, 7); x.arc(cx + 32, 290, 9, 0, 7); x.fill();
      x.strokeStyle = "#2b1d14"; x.lineWidth = 7; x.beginPath(); x.arc(cx, 320, 38, 0.15 * Math.PI, 0.85 * Math.PI); x.stroke();
    };
    person(290 + off, "#f0c9a0", "#2f2a2a");
    person(520 + off, "#e5b48c", "#f6f1e8");
    return c;
  }
  const samples = [0, 1, 2, 3].map(samplePhoto);

  let pvTimer = null;
  function schedulePreview() { clearTimeout(pvTimer); pvTimer = setTimeout(renderPreview, 120); }

  async function renderPreview() {
    await Strip.ensureFonts();
    const s = readForm();
    const { lines, date } = BS.stripText(s, eventRow);
    const { theme, font } = BS.stripStyle(s);
    const shots = samples.slice(0, pvCount);
    const mode = document.querySelector('input[name="pv_mode"]:checked').value;
    if (mode === "print") {
      const pr = Strip.compose(shots, { lines, date, theme, font, width: s.print_width_dots, forPrint: true });
      $("previewImg").src = preparePrint(pr.canvas, pr.photoRects, { rotation: s.print_rotation }).previewUrl;
    } else {
      const c = Strip.compose(shots, { lines, date, theme, font, width: 600 });
      $("previewImg").src = c.canvas.toDataURL("image/jpeg", 0.88);
    }
  }

  // ---------------------------------------------------------------
  // save / undo / reset
  // ---------------------------------------------------------------
  $("saveBtn").addEventListener("click", async () => {
    const s = readForm();
    $("saveBtn").disabled = true;
    try {
      saved = await BS.saveToServer(supabase, s);
      writeForm(saved);
      refreshUi();
      toast(KIOSK ? "Saved ✓ — the booth will use it when you close settings." : "Saved ✓ — the booth updates within a minute.");
      if (KIOSK && window.parent !== window) window.parent.postMessage("booth-settings-saved", location.origin);
    } catch (e) {
      console.error(e);
      const hint = /relation|does not exist|schema cache/i.test(e.message || "")
        ? " — run the latest supabase-booth.sql first." : "";
      toast("Couldn't save: " + (e.message || e) + hint, 8000);
      refreshUi();
    }
  });
  $("undoBtn").addEventListener("click", () => { writeForm(saved); refreshUi(); });

  // phone: preview opens as a pop-up
  $("previewBtn").addEventListener("click", () => { $("previewCol").classList.add("open"); schedulePreview(); });
  $("closePreviewBtn").addEventListener("click", () => $("previewCol").classList.remove("open"));
  $("previewCol").addEventListener("click", (e) => { if (e.target.id === "previewCol") $("previewCol").classList.remove("open"); });
  $("resetBtn").addEventListener("click", () => {
    if (!confirm("Reset every setting to its default? (Nothing is saved until you press Save.)")) return;
    writeForm(BS.sanitize({}));
    refreshUi();
  });
  window.addEventListener("beforeunload", (e) => { if (!KIOSK && isDirty()) { e.preventDefault(); e.returnValue = ""; } });
  window.boothSettingsDirty = () => $("appScreen").classList.contains("active") && isDirty();

  // ---------------------------------------------------------------
  // load
  // ---------------------------------------------------------------
  async function enterApp() {
    $("loginScreen").style.display = "none";
    $("appScreen").classList.add("active");
    $("saveBar").style.display = "";
    writeForm(saved);
    refreshUi();

    const [res, ev] = await Promise.all([
      BS.fetchFromServer(supabase),
      Promise.resolve(supabase.from("event_settings").select("*").eq("id", "default").maybeSingle()).catch(() => ({})),
    ]);
    eventRow = ev && ev.data ? ev.data : null;
    if (res.error) {
      const hint = /relation|does not exist|schema cache/i.test(res.error.message || "")
        ? " Run the latest supabase-booth.sql in Supabase first." : "";
      toast("Couldn't load settings: " + (res.error.message || res.error) + hint, 9000);
    } else {
      saved = BS.sanitize(res.settings || {});
    }
    $("f_title").placeholder = (eventRow && eventRow.event_name) || "Photobooth";
    writeForm(saved);
    refreshUi();
  }

  supabase.auth.getSession().then(({ data: { session } }) => { if (session) enterApp(); });
})();
