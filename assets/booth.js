// ============================================================
// booth.js — the kiosk: home screen, photobooth, video guestbook.
// Behaviour and text come from BoothSettings (edited on settings.html).
// ============================================================
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const cfg = window;
  const BUCKET = cfg.BOOTH_BUCKET || "booth-media";
  const SAVE_WIDTH = 1200; // px width of the colour strip saved to Supabase
  const SETTINGS_REFRESH_MS = 60 * 1000;
  const SHARE_BUCKET = cfg.SHARE_BUCKET || "booth-share";

  const { Printer, preparePrint } = window.BoothPrinter;
  const Strip = window.BoothStrip;
  const Queue = window.UploadQueue;
  const BS = window.BoothSettings;

  // current settings + translator (replaced when settings change)
  let S = BS.initial();
  let t = BS.makeT(S.language);
  let eventRow = null; // public.event_settings row from the disposable-camera app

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
  // Supabase
  // ---------------------------------------------------------------
  let supabase = null;
  if (window.supabase && cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY) {
    supabase = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    Queue.init(supabase, BUCKET);
  } else {
    toast("Supabase didn't load — check the internet and reload.", 8000);
  }

  const EVENT_CACHE_KEY = "booth-caption-v1";
  try { eventRow = JSON.parse(localStorage.getItem(EVENT_CACHE_KEY) || "null"); } catch (e) { /* ignore */ }

  // Pulls the latest booth settings + event captions. Never interrupts a
  // guest: changes are applied right away only on the home screen,
  // otherwise the next time the booth returns home.
  let pendingSettings = null;
  async function refreshSettings() {
    if (!supabase) return;
    const res = await BS.fetchFromServer(supabase);
    if (res.settings) {
      const next = BS.sanitize(res.settings);
      BS.writeCache(next);
      if (JSON.stringify(next) !== JSON.stringify(S)) {
        if (current === "homeScreen") applySettings(next);
        else pendingSettings = next;
      }
    }
    try {
      const { data } = await supabase.from("event_settings").select("*").eq("id", "default").maybeSingle();
      if (data) {
        eventRow = data;
        localStorage.setItem(EVENT_CACHE_KEY, JSON.stringify(data));
        applyTitle();
      }
    } catch (e) { /* table may not exist — fine */ }
  }
  setInterval(refreshSettings, SETTINGS_REFRESH_MS);

  function applySettings(next) {
    S = next;
    t = BS.makeT(S.language);
    document.documentElement.lang = S.language === "en" ? "en" : "ms";
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = (el.dataset.pre || "") + t(el.dataset.i18n);
    });
    $("choosePhoto").style.display = S.photo_enabled ? "" : "none";
    $("chooseVideo").style.display = S.video_enabled ? "" : "none";
    $("cam").classList.toggle("mirror", S.mirror);
    buildCountButtons();
    applyTitle();
    renderPills();
  }

  function applyTitle() {
    const lines = S.strip_use_event_captions && eventRow
      ? [eventRow.caption_line1, eventRow.caption_line2] : [S.strip_line1, S.strip_line2];
    const title = (S.title || "").trim()
      || (eventRow && (eventRow.event_name || "").trim())
      || (lines[1] || "").trim()
      || "Photobooth";
    $("homeTitle").textContent = title;
  }

  function stripOpts() {
    const { lines, date } = BS.stripText(S, eventRow);
    const { theme, font } = BS.stripStyle(S);
    return { lines, date, theme, font };
  }
  function printOpts() {
    return { rotation: S.print_rotation, feedLines: S.print_feed_lines, cut: S.print_auto_cut };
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
    setQr(null, null);
    show("homeScreen");
    if (pendingSettings) { applySettings(pendingSettings); pendingSettings = null; }
  }
  document.querySelectorAll("[data-home]").forEach((b) => b.addEventListener("click", goHome));

  // ---------------------------------------------------------------
  // camera
  // ---------------------------------------------------------------
  let stream = null;
  let streamKey = "";

  async function startCamera(withAudio) {
    const h = S.video_quality === "480" && withAudio ? 480 : 720;
    const key = `${withAudio}-${h}`;
    if (stream && streamKey === key && stream.getVideoTracks().some((tr) => tr.readyState === "live")) return;
    stopCamera();
    $("cameraError").classList.remove("show");
    const video = { facingMode: "user", width: { ideal: Math.round((h * 16) / 9) }, height: { ideal: h } };
    const audio = withAudio ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : false;
    stream = await navigator.mediaDevices.getUserMedia({ video, audio });
    streamKey = key;
    const cam = $("cam");
    cam.srcObject = stream;
    cam.classList.toggle("mirror", S.mirror);
    if (cam.readyState < 2) {
      await new Promise((res) => cam.addEventListener("loadeddata", res, { once: true }));
    }
    await cam.play().catch(() => {});
  }

  function stopCamera() {
    if (stream) stream.getTracks().forEach((tr) => tr.stop());
    stream = null;
    streamKey = "";
    $("cam").srcObject = null;
  }

  function showCameraError(err) {
    console.error(err);
    let msg = err && err.message ? err.message : String(err);
    if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) msg = t("cam.err.perm");
    else if (err && err.name === "NotFoundError") msg = t("cam.err.none");
    $("cameraErrorMsg").textContent = msg;
    $("cameraError").classList.add("show");
  }

  // Dashed 4:3 guide over the part of the preview that ends up in the strip.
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

  function buildCountButtons() {
    const box = $("countChoices");
    box.innerHTML = "";
    box.style.gridTemplateColumns = `repeat(${Math.min(4, S.photo_counts.length)}, minmax(0,1fr))`;
    S.photo_counts.forEach((n) => {
      const b = document.createElement("button");
      b.className = "countBtn";
      b.innerHTML = `<div class="mini">${"<span></span>".repeat(n)}</div><div class="n">${n}</div><div class="t"></div>`;
      b.querySelector(".t").textContent = n === 1 ? t("count.n1") : t("count.n", { n });
      b.addEventListener("click", () => { photoCount = n; startPhotoSession(); });
      box.appendChild(b);
    });
  }

  $("choosePhoto").addEventListener("click", () => {
    Strip.ensureFonts();
    if (S.photo_counts.length === 1) {
      photoCount = S.photo_counts[0];
      startPhotoSession();
    } else {
      show("countScreen");
    }
  });

  async function startPhotoSession() {
    const myRun = ++runId;
    shots = [];
    busy = true;
    $("shotDots").innerHTML = "";
    $("recBar").classList.remove("show");
    $("startRecBtn").classList.remove("show");
    $("frameGuide").classList.add("show");
    $("countdown").textContent = "";
    $("camMsg").textContent = t("cam.ready");
    show("cameraScreen");
    for (let i = 0; i < photoCount; i++) {
      const th = document.createElement("div");
      th.className = "thumb";
      $("shotDots").appendChild(th);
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
      $("camMsg").textContent = photoCount > 1 ? t("cam.shot", { i: i + 1, n: photoCount }) : t("cam.smile");
      if (!(await runCountdown(myRun, S.photo_countdown))) return;
      flash();
      let shot;
      try {
        shot = Strip.captureFrame($("cam"), S.mirror);
      } catch (e) {
        busy = false;
        showCameraError(e);
        return;
      }
      shots.push(shot);
      const img = document.createElement("img");
      img.src = shot.toDataURL("image/jpeg", 0.6);
      $("shotDots").children[i].appendChild(img);
      await sleep(i < photoCount - 1 ? S.shot_delay * 1000 : 700);
    }
    if (myRun !== runId) return;
    $("camMsg").textContent = "";
    if (S.photo_preview) {
      await showPhotoReview();
      busy = false;
    } else {
      stopCamera();
      savePrint();
    }
  }

  async function showPhotoReview() {
    await Strip.ensureFonts();
    const { canvas } = Strip.compose(shots, { ...stripOpts(), width: 600 });
    $("stripPreview").src = canvas.toDataURL("image/jpeg", 0.85);
    stopCamera();
    show("reviewScreen");
  }

  $("retakeBtn").addEventListener("click", startPhotoSession);
  document.querySelector("[data-cancel-photo]").addEventListener("click", goHome);

  let lastStrip = null; // print-version strip, kept for "try again"

  $("printBtn").addEventListener("click", () => { if (shots.length) savePrint(); else goHome(); });

  async function savePrint() {
    const myRun = ++runId;
    busy = true;
    setBusy({ title: t("busy.prep"), spinner: true });
    show("busyScreen");
    try {
      await Strip.ensureFonts();
      const opts = stripOpts();

      // 1) Save first — the photo is safe on the tablet even if printing fails.
      const color = Strip.compose(shots, { ...opts, width: SAVE_WIDTH });
      const blob = await canvasToBlob(color.canvas, "image/jpeg", 0.9);
      const id = uuid();
      const now = new Date();
      const path = `photos/${dayFolder(now)}/${id}.jpg`;
      // With QR download on, the strip goes to the public share bucket
      // (random, unguessable file name) so the guest's phone can open it.
      const bucket = S.photo_qr ? SHARE_BUCKET : BUCKET;
      await Queue.add({
        id, kind: "photo", blob, mime: "image/jpeg", path, bucket, table: "booth_photos",
        row: { id, storage_path: path, bucket, photo_count: shots.length, captured_at: now.toISOString() },
      });
      setQr(S.photo_qr ? path : null, id);

      // 2) Print.
      lastStrip = Strip.compose(shots, { ...opts, width: S.print_width_dots, forPrint: true });
      shots = [];
      if (myRun !== runId) return;
      await printStrip(myRun);
    } catch (e) {
      console.error(e);
      showPrintError(e);
    }
  }

  async function printStrip(myRun) {
    busy = true;
    setBusy({ title: t("busy.print.h"), sub: t("busy.print.s"), spinner: true });
    try {
      const { previewUrl, job } = preparePrint(lastStrip.canvas, lastStrip.photoRects, printOpts());
      $("busyPreview").src = previewUrl;
      $("busyPreview").style.display = "";
      if (!Printer.device) {
        const ok = await Printer.tryReconnectSilently();
        if (!ok) throw new Error(t("print.noprinter"));
      }
      for (let c = 0; c < S.print_copies; c++) await Printer.sendRaw(job);
      if (myRun !== runId) return;
      busy = false;
      showDone({ emoji: "🎉", title: t("print.done.h"), sub: t("print.done.s") });
    } catch (e) {
      console.error(e);
      showPrintError(e);
    }
  }

  function showPrintError(e) {
    busy = false;
    const qr = !!qrUrl;
    const noPrinter = e && e.message === t("print.noprinter");
    setBusy({
      title: qr && noPrinter ? t("print.noprinter.qr") : t("print.err.h"),
      sub: qr ? t("print.err.qr") : t("print.err.s"),
      error: qr && noPrinter ? "" : e.message || String(e),
      buttons: lastStrip
        ? [{ label: "↻ " + t("try.again"), primary: true, fn: () => printStrip(++runId) }, { label: t("done"), fn: goHome }]
        : [{ label: t("done"), primary: true, fn: goHome }],
    });
  }

  // ---------------------------------------------------------------
  // QR download
  // ---------------------------------------------------------------
  // The QR code points straight at the image file in the public share
  // bucket, so scanning it simply opens the photo. That link only works
  // once the upload has finished, so the QR is drawn only then; until
  // then the box shows "Preparing QR code…".
  let qrUrl = null;   // set while a QR is wanted (pending or shown)
  let qrId = null;    // queue item the QR is waiting for
  let qrReady = false;
  function publicUrl(path) {
    return `${cfg.SUPABASE_URL.replace(/\/+$/, "")}/storage/v1/object/public/${SHARE_BUCKET}/${path}`;
  }
  async function setQr(path, id) {
    qrUrl = path && typeof window.qrcode === "function" ? publicUrl(path) : null;
    qrId = qrUrl ? id : null;
    qrReady = false;
    document.querySelectorAll(".qrBox").forEach((b) => { b.hidden = true; b.classList.add("waiting"); });
    if (!qrUrl) return;
    $("busyScreen").querySelector(".qrBox").hidden = false;
    renderQrWait();
    // it may already be uploaded by the time we get here
    if (!(await Queue.isQueued(id)) && qrId === id) drawQr();
  }
  function drawQr() {
    if (!qrUrl || qrReady) return;
    const qr = window.qrcode(0, "M"); // auto size, medium error correction
    qr.addData(qrUrl);
    qr.make();
    const src = qr.createDataURL(8, 2);
    document.querySelectorAll(".qrImg").forEach((img) => { img.src = src; });
    document.querySelectorAll(".qrBox").forEach((b) => b.classList.remove("waiting"));
    qrReady = true;
  }
  function renderQrWait() {
    const offline = queueState && (!queueState.online || (queueState.pending && queueState.lastError));
    document.querySelectorAll(".qrWaitTxt").forEach((el) => { el.textContent = t(offline ? "qr.offline" : "qr.wait"); });
  }
  Queue.onUploaded((id) => { if (id === qrId) drawQr(); });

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

  $("chooseVideo").addEventListener("click", openVideoCamera);

  async function openVideoCamera() {
    const myRun = ++runId;
    busy = false;
    $("shotDots").innerHTML = "";
    $("frameGuide").classList.remove("show");
    $("recBar").classList.remove("show");
    $("startRecBtn").classList.remove("show");
    $("countdown").textContent = "";
    $("camMsg").textContent = t("rec.ready", { s: S.video_max_seconds });
    show("cameraScreen");
    if (pickMime() === null) {
      showCameraError(new Error(t("cam.err.rec")));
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
    if (S.video_countdown > 0) {
      $("camMsg").textContent = t("rec.in");
      if (!(await runCountdown(myRun, S.video_countdown))) return;
    }
    $("camMsg").textContent = "";
    startRecording(myRun);
  });

  function startRecording(myRun) {
    const MAX_SEC = S.video_max_seconds;
    const mime = pickMime();
    const chunks = [];
    const vbps = S.video_quality === "480" ? 1200000 : Number(cfg.VIDEO_BITS_PER_SECOND) || 2500000;
    try {
      recorder = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: vbps, audioBitsPerSecond: 128000 });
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
      const type = (mime || (chunks[0] && chunks[0].type) || "video/webm").split(";")[0];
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
      const left = Math.max(0, Math.ceil(MAX_SEC - s));
      $("recTimeTxt").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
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
      await Queue.add({
        id, kind: "video", blob: recorded.blob, mime: recorded.mime, path, table: "booth_videos",
        row: {
          id,
          storage_path: path,
          duration_seconds: Math.round(recorded.duration * 10) / 10,
          mime_type: recorded.mime,
          size_bytes: recorded.blob.size,
          captured_at: now.toISOString(),
        },
      });
      goHome();
      showDone({ emoji: "💌", title: t("video.done.h"), sub: t("video.done.s") });
    } catch (e) {
      console.error(e);
      toast(t("video.save.err") + ": " + (e.message || e), 6000);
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
    $("doneScreen").querySelector(".qrBox").hidden = !qrUrl;
    $("doneEmoji").textContent = emoji;
    $("doneTitle").textContent = title;
    $("doneSub").textContent = sub;
    show("doneScreen");
    // keep the QR up long enough to scan
    let left = qrUrl ? Math.max(S.done_seconds, S.qr_seconds) : S.done_seconds;
    clearInterval(doneTimer);
    const myRun = runId;
    const tick = () => {
      if (current !== "doneScreen" || myRun !== runId) return clearInterval(doneTimer);
      $("doneCountdown").textContent = t("done.back", { s: left });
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
    if ($("settings").classList.contains("active") || $("fullSettings").classList.contains("active")) return;
    const limit = current === "busyScreen" && qrUrl ? Math.max(S.idle_seconds, S.qr_seconds) : S.idle_seconds;
    if (Date.now() - lastTouch > limit * 1000) goHome();
  }, 5000);

  // ---------------------------------------------------------------
  // status pills
  // ---------------------------------------------------------------
  function setPill(el, cls, text) {
    el.classList.remove("ok", "warn");
    if (cls) el.classList.add(cls);
    el.querySelector(".txt").textContent = text;
  }
  let printerState = Printer.status();
  let queueState = null;
  function renderPills() {
    const p = printerState;
    setPill($("printerPill"), p.connected ? "ok" : "", "🖨️ " + (p.connected ? t("st.printer.ok") : t("st.printer.no")));
    setPill($("settingsPrinterPill"), p.connected ? "ok" : "", p.text);
    $("printerPill").style.display = S.photo_enabled ? "" : "none";
    const q = queueState;
    if (!q) return;
    let text, cls;
    if (!q.pending) { text = "✅ " + t("st.up.ok"); cls = "ok"; }
    else if (!q.online) { text = "📴 " + t("st.up.off", { n: q.pending }); cls = "warn"; }
    else { text = "⏳ " + t("st.up.wait", { n: q.pending }); cls = "warn"; }
    setPill($("uploadPill"), cls, text);
  }
  Printer.onStatus((s) => { printerState = s; renderPills(); });

  let pendingCount = 0;
  Queue.onChange((q) => {
    queueState = q;
    pendingCount = q.pending;
    if (qrUrl && !qrReady) renderQrWait();
    renderPills();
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
  // pointerup as well as click: some Android tablets in full-screen mode
  // swallow the first "click" near the top edge of the screen.
  let gearOpenedAt = 0;
  const openHostPanel = (e) => {
    if (e) e.preventDefault();
    if (Date.now() - gearOpenedAt < 600) return;
    gearOpenedAt = Date.now();
    $("settings").classList.add("active");
  };
  $("gearBtn").addEventListener("pointerup", openHostPanel);
  $("gearBtn").addEventListener("click", openHostPanel);

  // Full settings editor = settings.html?kiosk=1 in an overlay. In kiosk
  // mode that page keeps the admin login in memory only, so closing the
  // overlay (which unloads the page) signs out again.
  $("openFullSettingsBtn").addEventListener("click", () => {
    $("settings").classList.remove("active");
    $("fullSettingsFrame").src = "settings.html?kiosk=1";
    $("fullSettings").classList.add("active");
  });
  $("closeFullSettingsBtn").addEventListener("click", () => {
    const win = $("fullSettingsFrame").contentWindow;
    if (win && win.boothSettingsDirty && win.boothSettingsDirty() &&
        !confirm("You have unsaved changes. Close without saving?")) return;
    $("fullSettings").classList.remove("active");
    $("fullSettingsFrame").src = "about:blank";
    refreshSettings();
  });
  // the settings page tells us when it saved, so the booth updates at once
  window.addEventListener("message", (ev) => {
    if (ev.origin === location.origin && ev.data === "booth-settings-saved") refreshSettings();
  });

  $("closeSettingsBtn").addEventListener("click", () => {
    $("settings").classList.remove("active");
    refreshSettings();
  });

  $("connectPrinterBtn").addEventListener("click", async () => {
    try {
      await Printer.connectPicker();
      toast("Printer connected 🎉");
    } catch (e) {
      if (e && e.name === "NotFoundError") return; // picker cancelled
      toast(e.message || String(e), 6000);
    }
  });

  $("testPrintBtn").addEventListener("click", async () => {
    try {
      await Strip.ensureFonts();
      const tc = document.createElement("canvas");
      tc.width = 800; tc.height = 600;
      const ctx = tc.getContext("2d");
      const g = ctx.createLinearGradient(0, 0, 800, 0);
      g.addColorStop(0, "#000"); g.addColorStop(1, "#fff");
      ctx.fillStyle = g; ctx.fillRect(0, 0, 800, 600);
      ctx.fillStyle = "#fff"; ctx.font = "700 90px Poppins"; ctx.textAlign = "center";
      ctx.fillText("TEST", 400, 330);
      const pr = Strip.compose([tc], { ...stripOpts(), width: S.print_width_dots, forPrint: true });
      const { job } = preparePrint(pr.canvas, pr.photoRects, printOpts());
      if (!Printer.device && !(await Printer.tryReconnectSilently())) throw new Error("Connect the printer first.");
      await Printer.sendRaw(job);
      toast("Test print sent ✓");
    } catch (e) {
      toast("Test print failed: " + (e.message || e), 6000);
    }
  });

  $("uploadNowBtn").addEventListener("click", () => { Queue.flush(); toast("Uploading…"); });

  // Step-by-step check of the Supabase setup, so problems on the day
  // can be told apart: no internet vs. SQL not run vs. upload blocked.
  $("checkBtn").addEventListener("click", async () => {
    const out = $("checkResult");
    const lines = [];
    const show = () => { out.textContent = lines.join("\n"); };
    const base = cfg.SUPABASE_URL.replace(/\/+$/, "");
    const headers = { apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + cfg.SUPABASE_ANON_KEY };
    const step = async (label, fn) => {
      lines.push("⏳ " + label);
      show();
      let res;
      try { res = await fn(); } catch (e) { res = "❌ " + (e.message || e) + " — can't reach Supabase (internet/Wi-Fi?)"; }
      const ok = res.startsWith("✅");
      const m = res.match(/^(❌|⚠️)\s*(.*)$/s) || ["", "❌", res];
      lines[lines.length - 1] = ok ? "✅ " + label : `${m[1]} ${label}\n     ${m[2]}`;
      show();
      return res.startsWith("✅");
    };
    $("checkBtn").disabled = true;
    const sqlHint = "Run supabase-booth.sql in Supabase → SQL Editor.";
    await step("Supabase reachable", async () => {
      const r = await fetch(`${base}/rest/v1/booth_settings?select=id&limit=1`, { headers, cache: "no-store" });
      if (r.ok) return "✅";
      const j = await r.json().catch(() => ({}));
      if (r.status === 404 || /does not exist|schema cache/i.test(j.message || "")) return "❌ Settings table missing. " + sqlHint;
      return `❌ ${r.status} ${j.message || ""}`;
    });
    await step("Photo table up to date", async () => {
      const r = await fetch(`${base}/rest/v1/booth_photos?select=bucket&limit=0`, { headers, cache: "no-store" });
      if (r.ok) return "✅";
      const j = await r.json().catch(() => ({}));
      return "❌ " + (j.message || r.status) + ". " + sqlHint;
    });
    await step("QR download folder (booth-share)", async () => {
      const r = await fetch(`${base}/storage/v1/object/public/${SHARE_BUCKET}/__check__.jpg`, { cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      const msg = `${j.message || ""} ${j.error || ""}`;
      if (/bucket not found/i.test(msg)) return "❌ Folder doesn't exist. " + sqlHint;
      if (/not.?found/i.test(msg)) return "✅";
      return `⚠️ Unexpected answer: ${r.status} ${msg}`;
    });
    await step("Test upload", async () => {
      // a 1x1 white JPEG, uploaded the same way as a real strip
      const c = document.createElement("canvas");
      c.width = c.height = 1;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 1, 1);
      const blob = await canvasToBlob(c, "image/jpeg", 0.8);
      const bucket = S.photo_qr ? SHARE_BUCKET : BUCKET;
      const { error } = await supabase.storage.from(bucket).upload(`checks/${uuid()}.jpg`, blob, { contentType: "image/jpeg" });
      if (!error) return "✅";
      return `❌ ${error.message || error}${error.statusCode ? " (" + error.statusCode + ")" : ""}` +
        (/row-level security|not found/i.test(error.message || "") ? ". " + sqlHint : "");
    });
    $("checkBtn").disabled = false;
    Queue.flush();
  });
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
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { keepAwake(); refreshSettings(); }
  });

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
  applySettings(S);
  refreshSettings();
  Printer.tryReconnectSilently();
  Strip.ensureFonts();
})();
