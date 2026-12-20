// ============================================================
// booth.js — the kiosk: home screen, photobooth, video guestbook.
// ============================================================
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const cfg = window;
  const BUCKET = cfg.BOOTH_BUCKET || "booth-media";
  const MAX_SEC = Number(cfg.VIDEO_MAX_SECONDS) || 30;
  const COUNTDOWN = Number(cfg.PHOTO_COUNTDOWN_SECONDS) || 3;
  const MIRROR = cfg.MIRROR_CAMERA !== false;
  const IDLE_MS = (Number(cfg.IDLE_RESET_SECONDS) || 60) * 1000;
  const SAVE_WIDTH = 1200; // px width of the colour strip saved to Supabase

  const { Printer, preparePrint } = window.BoothPrinter;
  const Strip = window.BoothStrip;
  const Queue = window.UploadQueue;

  // ---------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------
  let toastTimer;
  function toast(msg, ms = 3500) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), ms);
  }
  function escapeHtml(s) {
    const d = document.createElement("div");
    d.textContent = s;
    return d.innerHTML;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  function dayFolder(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  const canvasToBlob = (c, type, q) => new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't encode image"))), type, q));

  // ---------------------------------------------------------------
  // Supabase + event settings
  // ---------------------------------------------------------------
  let supabase = null;
  if (window.supabase && cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY) {
    supabase = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    Queue.init(supabase, BUCKET);
  } else {
    toast("Supabase tak dapat load — semak internet & reload.", 8000);
  }

  // Footer text: config.js STRIP_LINE* win; otherwise the caption lines
  // from the disposable-camera admin's Event Settings.
  const caption = { name: "", lines: [cfg.STRIP_LINE1 || "", cfg.STRIP_LINE2 || "", cfg.STRIP_LINE3 || ""] };
  const configHasLines = caption.lines.some((s) => s.trim());
  const CAPTION_CACHE_KEY = "booth-caption-v1";
  try {
    const cached = JSON.parse(localStorage.getItem(CAPTION_CACHE_KEY) || "null");
    if (cached) applyEventSettings(cached);
  } catch (e) { /* ignore */ }

  function applyEventSettings(row) {
    if (!row) return;
    if (row.event_name && row.event_name.trim()) caption.name = row.event_name.trim();
    if (!configHasLines) caption.lines = [row.caption_line1 || "", row.caption_line2 || "", row.caption_line3 || ""];
    $("homeTitle").textContent = caption.name || caption.lines[1] || "Photobooth";
  }
  if (supabase) {
    supabase.from("event_settings").select("*").eq("id", "default").maybeSingle().then(({ data }) => {
      if (!data) return;
      applyEventSettings(data);
      try { localStorage.setItem(CAPTION_CACHE_KEY, JSON.stringify(data)); } catch (e) { /* ignore */ }
    }).catch(() => {});
  }
  function stripDate() {
    if (cfg.STRIP_DATE === false) return "";
    if (typeof cfg.STRIP_DATE === "string" && cfg.STRIP_DATE.trim()) return cfg.STRIP_DATE.trim();
    return Strip.formatDate(new Date());
  }

  // ---------------------------------------------------------------
  // screens
  // ---------------------------------------------------------------
  let current = "homeScreen";
  let runId = 0; // bumped on every navigation; async flows stop when it changes
  function show(id) {
    document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("active", s.id === id));
    current = id;
  }
  function goHome() {
    runId++;
    busy = false;
    stopRecorder(true);
    stopCamera();
    clearReviewVideo();
    shots = [];
    recorded = null;
    $("nameInput").value = "";
    show("homeScreen");
  }
  document.querySelectorAll("[data-home]").forEach((b) => b.addEventListener("click", goHome));

  // ---------------------------------------------------------------
  // camera
  // ---------------------------------------------------------------
  let stream = null;
  let streamHasAudio = false;

  async function startCamera(withAudio) {
    if (stream && streamHasAudio === withAudio && stream.getVideoTracks().some((t) => t.readyState === "live")) return;
    stopCamera();
    $("cameraError").classList.remove("show");
    const video = {
      facingMode: "user",
      width: { ideal: Number(cfg.VIDEO_WIDTH) || 1280 },
      height: { ideal: Number(cfg.VIDEO_HEIGHT) || 720 },
    };
    const audio = withAudio ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : false;
    stream = await navigator.mediaDevices.getUserMedia({ video, audio });
    streamHasAudio = withAudio;
    const cam = $("cam");
    cam.srcObject = stream;
    cam.classList.toggle("mirror", MIRROR);
    if (cam.readyState < 2) {
      await new Promise((res) => cam.addEventListener("loadeddata", res, { once: true }));
    }
    await cam.play().catch(() => {});
  }

  function stopCamera() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    $("cam").srcObject = null;
  }

  function showCameraError(err) {
    console.error(err);
    let msg = err && err.message ? err.message : String(err);
    if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) {
      msg = "Kebenaran kamera/mikrofon ditolak. Buka tetapan Chrome → Site settings dan benarkan Camera & Microphone untuk laman ini.";
    } else if (err && err.name === "NotFoundError") {
      msg = "Tiada kamera dijumpai pada peranti ini.";
    }
    $("cameraErrorMsg").textContent = msg;
    $("cameraError").classList.add("show");
  }

  // Positions the dashed 4:3 guide over the part of the (cover-fitted)
  // preview that will actually end up in the strip.
  function placeFrameGuide() {
    const cam = $("cam"), g = $("frameGuide");
    const vw = cam.videoWidth, vh = cam.videoHeight;
    if (!vw || !vh) return;
    const W = cam.clientWidth, H = cam.clientHeight;
    const scale = Math.max(W / vw, H / vh);
    let cw = vw, ch = (vw * 3) / 4;
    if (ch > vh) { ch = vh; cw = (vh * 4) / 3; }
    g.style.width = Math.min(W, cw * scale) - 6 + "px";
    g.style.height = Math.min(H, ch * scale) - 6 + "px";
  }
  window.addEventListener("resize", placeFrameGuide);

  async function runCountdown(myRun, seconds) {
    const el = $("countdown");
    for (let s = seconds; s >= 1; s--) {
      if (myRun !== runId) return false;
      el.textContent = s;
      el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop");
      await sleep(1000);
    }
    el.textContent = "";
    return myRun === runId;
  }

  function flash() {
    const f = $("flash");
    f.classList.remove("go"); void f.offsetWidth; f.classList.add("go");
  }

  $("camBackBtn").addEventListener("click", goHome);

  // ---------------------------------------------------------------
  // PHOTOBOOTH
  // ---------------------------------------------------------------
  let photoCount = 1;
  let shots = [];
  let busy = false;

  (function buildCountButtons() {
    const labels = ["", "1 gambar", "2 gambar", "3 gambar", "4 gambar"];
    for (let n = 1; n <= 4; n++) {
      const b = document.createElement("button");
      b.className = "countBtn";
      b.innerHTML = `<div class="mini">${"<span></span>".repeat(n)}</div><div class="n">${n}</div><div class="t">${labels[n]}</div>`;
      b.addEventListener("click", () => { photoCount = n; startPhotoSession(); });
      $("countChoices").appendChild(b);
    }
  })();

  $("choosePhoto").addEventListener("click", () => {
    show("countScreen");
    Strip.ensureFonts();
  });

  async function startPhotoSession() {
    const myRun = ++runId;
    shots = [];
    busy = true;
    $("shotDots").innerHTML = "";
    $("recBar").classList.remove("show");
    $("startRecBtn").classList.remove("show");
    $("frameGuide").classList.add("show");
    $("camMsg").textContent = "Bersedia… · Get ready!";
    show("cameraScreen");
    for (let i = 0; i < photoCount; i++) {
      const t = document.createElement("div");
      t.className = "thumb";
      $("shotDots").appendChild(t);
    }
    try {
      await startCamera(false);
    } catch (e) {
      busy = false;
      showCameraError(e);
      return;
    }
    placeFrameGuide();
    await sleep(900);

    for (let i = 0; i < photoCount; i++) {
      if (myRun !== runId) return;
      $("camMsg").textContent = photoCount > 1 ? `Gambar ${i + 1} / ${photoCount}` : "Senyum! · Smile!";
      if (!(await runCountdown(myRun, COUNTDOWN))) return;
      flash();
      let shot;
      try {
        shot = Strip.captureFrame($("cam"), MIRROR);
      } catch (e) {
        busy = false;
        showCameraError(e);
        return;
      }
      shots.push(shot);
      const thumb = $("shotDots").children[i];
      const img = document.createElement("img");
      img.src = shot.toDataURL("image/jpeg", 0.6);
      thumb.appendChild(img);
      await sleep(i < photoCount - 1 ? 1300 : 700);
    }
    if (myRun !== runId) return;
    $("camMsg").textContent = "";
    await showPhotoReview();
    busy = false;
  }

  async function showPhotoReview() {
    await Strip.ensureFonts();
    const { canvas } = Strip.compose(shots, { width: 600, lines: caption.lines, date: stripDate() });
    $("stripPreview").src = canvas.toDataURL("image/jpeg", 0.85);
    stopCamera();
    show("reviewScreen");
  }

  $("retakeBtn").addEventListener("click", startPhotoSession);
  document.querySelector("[data-cancel-photo]").addEventListener("click", goHome);

  let lastStrip = null; // { printCanvas, rects } for "try again"

  $("printBtn").addEventListener("click", async () => {
    if (!shots.length) return goHome();
    const myRun = ++runId;
    busy = true;
    setBusy({ title: "Sedang sediakan gambar…", sub: "Preparing your strip", spinner: true });
    show("busyScreen");
    try {
      await Strip.ensureFonts();
      const opts = { lines: caption.lines, date: stripDate() };

      // 1) Save first — the photo is safe on the tablet even if printing fails.
      const color = Strip.compose(shots, { ...opts, width: SAVE_WIDTH });
      const blob = await canvasToBlob(color.canvas, "image/jpeg", 0.9);
      const id = uuid();
      const now = new Date();
      await Queue.add({
        id,
        kind: "photo",
        blob,
        mime: "image/jpeg",
        path: `photos/${dayFolder(now)}/${id}.jpg`,
        table: "booth_photos",
        row: { id, storage_path: `photos/${dayFolder(now)}/${id}.jpg`, photo_count: shots.length, captured_at: now.toISOString() },
      });

      // 2) Print.
      const pr = Strip.compose(shots, { ...opts, width: Number(cfg.PRINT_WIDTH_DOTS) || 576, forPrint: true });
      lastStrip = pr;
      shots = [];
      if (myRun !== runId) return;
      await printStrip(myRun);
    } catch (e) {
      console.error(e);
      showPrintError(e);
    }
  });

  async function printStrip(myRun) {
    busy = true;
    setBusy({ title: "Sedang print…", sub: "Printing your strip 📸", spinner: true });
    try {
      const { previewUrl, job } = preparePrint(lastStrip.canvas, lastStrip.photoRects);
      $("busyPreview").src = previewUrl;
      $("busyPreview").style.display = "";
      if (!Printer.device) {
        const ok = await Printer.tryReconnectSilently();
        if (!ok) throw new Error("Printer belum disambung. Minta tuan rumah sambungkan printer. (Your photo is saved.)");
      }
      await Printer.sendRaw(job);
      if (myRun !== runId) return;
      busy = false;
      showDone({ emoji: "🎉", title: "Siap! Ambil gambar anda", sub: "Done! Grab your strip from the printer 🤍" });
    } catch (e) {
      console.error(e);
      showPrintError(e);
    }
  }

  function showPrintError(e) {
    busy = false;
    setBusy({
      title: "Alamak, tak dapat print",
      sub: "Jangan risau — gambar anda dah disimpan. · Don't worry, your photo is saved.",
      error: e.message || String(e),
      buttons: lastStrip
        ? [{ label: "↻ Cuba lagi · Try again", primary: true, fn: () => printStrip(++runId) }, { label: "Selesai · Done", fn: goHome }]
        : [{ label: "Selesai · Done", primary: true, fn: goHome }],
    });
  }

  function setBusy({ title, sub, spinner, error, buttons }) {
    $("busyTitle").textContent = title || "";
    $("busySub").textContent = sub || "";
    $("busySpinner").style.display = spinner ? "" : "none";
    $("busyError").innerHTML = error ? `<div class="error-box">${escapeHtml(error)}</div>` : "";
    const bb = $("busyBtns");
    bb.innerHTML = "";
    (buttons || []).forEach((b) => {
      const el = document.createElement("button");
      el.className = "btn " + (b.primary ? "primary big" : "ghost");
      el.textContent = b.label;
      el.addEventListener("click", b.fn);
      bb.appendChild(el);
    });
    if (spinner && !error) $("busyPreview").style.display = "none";
  }

  // ---------------------------------------------------------------
  // VIDEO GUESTBOOK
  // ---------------------------------------------------------------
  $("maxSecTxt").textContent = MAX_SEC;
  $("maxSecTxt2").textContent = MAX_SEC;

  let recorder = null;
  let recorded = null; // { blob, mime, duration }
  let recTimer = null;

  function pickMime() {
    if (!window.MediaRecorder) return null;
    const options = [
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      "video/mp4;codecs=avc1,mp4a",
      "video/mp4",
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
    ];
    return options.find((m) => MediaRecorder.isTypeSupported(m)) || "";
  }

  $("chooseVideo").addEventListener("click", () => {
    show("nameScreen");
    setTimeout(() => $("nameInput").focus(), 200);
  });
  $("nameInput").addEventListener("keydown", (e) => { if (e.key === "Enter") $("nameNextBtn").click(); });
  $("nameNextBtn").addEventListener("click", () => {
    $("nameInput").blur();
    openVideoCamera();
  });

  async function openVideoCamera() {
    const myRun = ++runId;
    busy = false;
    $("shotDots").innerHTML = "";
    $("frameGuide").classList.remove("show");
    $("recBar").classList.remove("show");
    $("startRecBtn").classList.remove("show");
    $("countdown").textContent = "";
    $("camMsg").textContent = "Sedia? · Ready?";
    show("cameraScreen");
    if (pickMime() === null) {
      showCameraError(new Error("Browser ini tak boleh rakam video. Guna Chrome terkini."));
      return;
    }
    try {
      await startCamera(true);
    } catch (e) {
      showCameraError(e);
      return;
    }
    if (myRun !== runId) return;
    $("startRecBtn").classList.add("show");
  }

  $("startRecBtn").addEventListener("click", async () => {
    const myRun = ++runId;
    busy = true;
    $("startRecBtn").classList.remove("show");
    $("camMsg").textContent = "Rakaman bermula dalam… · Recording in…";
    if (!(await runCountdown(myRun, 3))) return;
    $("camMsg").textContent = "";
    startRecording(myRun);
  });

  function startRecording(myRun) {
    const mime = pickMime();
    const chunks = [];
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: mime || undefined,
        videoBitsPerSecond: Number(cfg.VIDEO_BITS_PER_SECOND) || 2500000,
        audioBitsPerSecond: 128000,
      });
    } catch (e) {
      busy = false;
      showCameraError(e);
      return;
    }
    const startedAt = Date.now();
    recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    recorder.onstop = () => {
      clearInterval(recTimer);
      $("recBar").classList.remove("show");
      const discarded = recorder && recorder._discard;
      recorder = null;
      if (discarded || myRun !== runId) return;
      const type = (mime || chunks[0]?.type || "video/webm").split(";")[0];
      recorded = {
        blob: new Blob(chunks, { type }),
        mime: type,
        duration: Math.min(MAX_SEC, (Date.now() - startedAt) / 1000),
      };
      busy = false;
      showVideoReview();
    };
    recorder.start(1000);

    $("recBar").classList.add("show");
    const bar = $("recProgress").firstElementChild;
    const tick = () => {
      const s = (Date.now() - startedAt) / 1000;
      const left = Math.max(0, MAX_SEC - s);
      $("recTimeTxt").textContent = `0:${String(Math.ceil(left)).padStart(2, "0")}`;
      bar.style.width = Math.min(100, (s / MAX_SEC) * 100) + "%";
      if (s >= MAX_SEC) stopRecorder(false);
    };
    tick();
    recTimer = setInterval(tick, 200);
  }

  function stopRecorder(discard) {
    clearInterval(recTimer);
    if (recorder && recorder.state !== "inactive") {
      recorder._discard = !!discard;
      try { recorder.stop(); } catch (e) { /* ignore */ }
    }
  }
  $("stopBtn").addEventListener("click", () => stopRecorder(false));

  let reviewUrl = null;
  function clearReviewVideo() {
    const v = $("reviewVideo");
    v.pause();
    v.removeAttribute("src");
    v.load();
    if (reviewUrl) URL.revokeObjectURL(reviewUrl);
    reviewUrl = null;
  }
  function showVideoReview() {
    clearReviewVideo();
    reviewUrl = URL.createObjectURL(recorded.blob);
    const v = $("reviewVideo");
    v.src = reviewUrl;
    show("videoReviewScreen");
    v.play().catch(() => {});
  }

  $("videoRetakeBtn").addEventListener("click", () => {
    clearReviewVideo();
    recorded = null;
    openVideoCamera();
  });
  document.querySelector("[data-cancel-video]").addEventListener("click", goHome);

  $("videoSaveBtn").addEventListener("click", async () => {
    if (!recorded) return goHome();
    $("videoSaveBtn").disabled = true;
    try {
      const id = uuid();
      const now = new Date();
      const ext = recorded.mime.includes("mp4") ? "mp4" : "webm";
      const path = `videos/${dayFolder(now)}/${id}.${ext}`;
      const name = $("nameInput").value.trim().slice(0, 60) || null;
      await Queue.add({
        id,
        kind: "video",
        blob: recorded.blob,
        mime: recorded.mime,
        path,
        table: "booth_videos",
        row: {
          id,
          storage_path: path,
          guest_name: name,
          duration_seconds: Math.round(recorded.duration * 10) / 10,
          mime_type: recorded.mime,
          size_bytes: recorded.blob.size,
          captured_at: now.toISOString(),
        },
      });
      const who = name ? `, ${name}` : "";
      goHome();
      showDone({ emoji: "💌", title: `Terima kasih${who}!`, sub: "Ucapan anda dah disimpan untuk pengantin 🤍 · Your message has been saved." });
    } catch (e) {
      console.error(e);
      toast("Tak dapat simpan video: " + (e.message || e), 6000);
    } finally {
      $("videoSaveBtn").disabled = false;
    }
  });

  // ---------------------------------------------------------------
  // done screen (auto-return home)
  // ---------------------------------------------------------------
  let doneTimer = null;
  function showDone({ emoji, title, sub }) {
    stopCamera();
    $("doneEmoji").textContent = emoji;
    $("doneTitle").textContent = title;
    $("doneSub").textContent = sub;
    show("doneScreen");
    let left = 8;
    clearInterval(doneTimer);
    const myRun = runId;
    const tick = () => {
      if (current !== "doneScreen" || myRun !== runId) return clearInterval(doneTimer);
      $("doneCountdown").textContent = `Kembali ke menu dalam ${left}s`;
      if (left-- <= 0) { clearInterval(doneTimer); goHome(); }
    };
    tick();
    doneTimer = setInterval(tick, 1000);
  }

  // ---------------------------------------------------------------
  // idle reset — a guest who walks away mid-way doesn't leave the
  // booth stuck on their screen.
  // ---------------------------------------------------------------
  let lastTouch = Date.now();
  ["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, () => { lastTouch = Date.now(); }, true));
  setInterval(() => {
    if (current === "homeScreen" || current === "doneScreen" || busy || recorder) return;
    if ($("settings").classList.contains("active")) return;
    if (Date.now() - lastTouch > IDLE_MS) goHome();
  }, 5000);

  // ---------------------------------------------------------------
  // status pills
  // ---------------------------------------------------------------
  function setPill(el, cls, text) {
    el.classList.remove("ok", "warn");
    if (cls) el.classList.add(cls);
    el.querySelector(".txt").textContent = text;
  }
  Printer.onStatus((s) => {
    setPill($("printerPill"), s.connected ? "ok" : "", s.connected ? "🖨️ Printer sedia" : "🖨️ " + s.text);
    setPill($("settingsPrinterPill"), s.connected ? "ok" : "", s.text);
  });

  let pendingCount = 0;
  Queue.onChange((q) => {
    pendingCount = q.pending;
    let text, cls;
    if (!q.pending) { text = "✅ Semua dah upload"; cls = "ok"; }
    else if (!q.online) { text = `📴 Offline — ${q.pending} disimpan di tablet`; cls = "warn"; }
    else { text = `⏳ ${q.pending} menunggu upload`; cls = "warn"; }
    setPill($("uploadPill"), cls, text);
    $("settingsInfo").textContent =
      `Waiting on this tablet: ${q.pending} (${q.photos} photo strips, ${q.videos} videos)\n` +
      `Internet: ${q.online ? "online" : "OFFLINE"}${q.uploading ? " · uploading…" : ""}` +
      (q.lastError && q.pending ? `\nLast error: ${q.lastError}` : "") +
      (q.pending ? "\n⚠️ Don't clear Chrome data until this shows 0." : "");
  });

  // Warn before the page is closed while items are still only on the tablet.
  window.addEventListener("beforeunload", (e) => {
    if (pendingCount > 0) { e.preventDefault(); e.returnValue = ""; }
  });

  // ---------------------------------------------------------------
  // hidden settings: long-press the title for 1.5s
  // ---------------------------------------------------------------
  let pressTimer = null;
  const title = $("homeTitle");
  title.addEventListener("pointerdown", () => {
    pressTimer = setTimeout(() => $("settings").classList.add("active"), 1500);
  });
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => title.addEventListener(ev, () => clearTimeout(pressTimer)));
  title.addEventListener("contextmenu", (e) => e.preventDefault());
  $("closeSettingsBtn").addEventListener("click", () => $("settings").classList.remove("active"));

  $("connectPrinterBtn").addEventListener("click", async () => {
    try {
      await Printer.connectPicker();
      toast("Printer dah disambung! 🎉");
    } catch (e) {
      if (e && e.name === "NotFoundError") return; // picker cancelled
      toast(e.message || String(e), 6000);
    }
  });

  $("testPrintBtn").addEventListener("click", async () => {
    try {
      await Strip.ensureFonts();
      // a grey-gradient test "photo" + the real footer text
      const t = document.createElement("canvas");
      t.width = 800; t.height = 600;
      const ctx = t.getContext("2d");
      const g = ctx.createLinearGradient(0, 0, 800, 0);
      g.addColorStop(0, "#000"); g.addColorStop(1, "#fff");
      ctx.fillStyle = g; ctx.fillRect(0, 0, 800, 600);
      ctx.fillStyle = "#fff"; ctx.font = "700 90px Poppins"; ctx.textAlign = "center";
      ctx.fillText("TEST", 400, 330);
      const pr = Strip.compose([t], { width: Number(cfg.PRINT_WIDTH_DOTS) || 576, forPrint: true, lines: caption.lines, date: stripDate() });
      const { job } = preparePrint(pr.canvas, pr.photoRects);
      if (!Printer.device && !(await Printer.tryReconnectSilently())) throw new Error("Connect the printer first.");
      await Printer.sendRaw(job);
      toast("Test print sent ✓");
    } catch (e) {
      toast("Test print failed: " + (e.message || e), 6000);
    }
  });

  $("uploadNowBtn").addEventListener("click", () => { Queue.flush(); toast("Uploading…"); });
  $("reloadBtn").addEventListener("click", () => location.reload());
  $("fullscreenBtn").addEventListener("click", () => {
    const el = document.documentElement;
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
  });

  // ---------------------------------------------------------------
  // keep the screen awake while the booth is open
  // ---------------------------------------------------------------
  let wakeLock = null;
  async function keepAwake() {
    try {
      if ("wakeLock" in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => { wakeLock = null; });
      }
    } catch (e) { /* not critical */ }
  }
  document.addEventListener("pointerdown", keepAwake, { once: true });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") keepAwake(); });

  // ---------------------------------------------------------------
  // floating hearts
  // ---------------------------------------------------------------
  (function hearts() {
    const box = document.querySelector(".hearts");
    for (let i = 0; i < 14; i++) {
      const s = document.createElement("span");
      s.textContent = "♥";
      s.style.left = Math.random() * 100 + "%";
      s.style.fontSize = 12 + Math.random() * 22 + "px";
      s.style.animationDuration = 14 + Math.random() * 16 + "s";
      s.style.animationDelay = -Math.random() * 30 + "s";
      box.appendChild(s);
    }
  })();

  // boot
  Printer.tryReconnectSilently();
  Strip.ensureFonts();
})();
