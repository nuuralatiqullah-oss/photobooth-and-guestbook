// ============================================================
// admin.js — view, download and delete booth photos & videos.
// Signs in with the same Supabase admin account as the
// disposable-camera app.
// ============================================================
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const BUCKET = window.BOOTH_BUCKET || "booth-media";
  const SIGNED_URL_TTL = 6 * 3600;
  const FREE_PLAN_BYTES = 1024 * 1024 * 1024;
  const PAGE = 1000;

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
    d.textContent = s == null ? "" : String(s);
    return d.innerHTML;
  }
  function fmtTime(iso) {
    const d = new Date(iso);
    return d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  function fmtBytes(b) {
    if (!b) return "0 MB";
    if (b < 1024 * 1024) return (b / 1024).toFixed(0) + " KB";
    if (b < 1024 * 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + " MB";
    return (b / 1024 / 1024 / 1024).toFixed(2) + " GB";
  }
  function stamp(iso) {
    const d = new Date(iso), p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  }
  function safeName(s) {
    return String(s || "").normalize("NFKD").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 40);
  }

  if (!window.supabase) {
    $("loginErr").textContent = "Supabase library didn't load — check the internet connection and reload.";
    $("loginErr").style.display = "block";
    return;
  }
  const supabase = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);

  // ---------------------------------------------------------------
  // auth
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
  $("logoutBtn").addEventListener("click", async () => {
    await supabase.auth.signOut();
    location.reload();
  });

  function enterApp() {
    $("loginScreen").style.display = "none";
    $("appScreen").classList.add("active");
    loadAll();
  }

  // ---------------------------------------------------------------
  // tabs
  // ---------------------------------------------------------------
  let activeTab = "photosPanel";
  document.querySelectorAll(".tabBtn").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".tabBtn").forEach((x) => x.classList.toggle("active", x === b));
    document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === b.dataset.tab));
    activeTab = b.dataset.tab;
    $("dlAllBtn").textContent = activeTab === "photosPanel" ? "⬇️ Download all photos" : "⬇️ Download all videos";
  }));
  $("dlAllBtn").textContent = "⬇️ Download all photos";

  // ---------------------------------------------------------------
  // data
  // ---------------------------------------------------------------
  let photos = [], videos = [];
  const urls = new Map(); // "bucket/path" -> signed url
  const bucketOf = (row) => row.bucket || BUCKET;
  const keyOf = (row) => bucketOf(row) + "/" + row.storage_path;

  async function selectAll(table) {
    let rows = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from(table).select("*")
        .order("captured_at", { ascending: false }).range(from, from + PAGE - 1);
      if (error) throw error;
      rows = rows.concat(data || []);
      if (!data || data.length < PAGE) return rows;
    }
  }

  async function signUrls(rows) {
    const byBucket = new Map();
    rows.filter((r) => !urls.has(keyOf(r))).forEach((r) => {
      const b = bucketOf(r);
      if (!byBucket.has(b)) byBucket.set(b, []);
      byBucket.get(b).push(r.storage_path);
    });
    for (const [bucket, need] of byBucket) {
      for (let i = 0; i < need.length; i += 200) {
        const batch = need.slice(i, i + 200);
        const { data, error } = await supabase.storage.from(bucket).createSignedUrls(batch, SIGNED_URL_TTL);
        if (error) throw error;
        (data || []).forEach((d) => { if (d.signedUrl) urls.set(bucket + "/" + d.path, d.signedUrl); });
      }
    }
  }

  async function loadAll() {
    $("refreshBtn").disabled = true;
    try {
      [photos, videos] = await Promise.all([selectAll("booth_photos"), selectAll("booth_videos")]);
      await signUrls([...photos, ...videos]);
      render();
    } catch (e) {
      console.error(e);
      const hint = /relation|does not exist|schema cache/i.test(e.message || "")
        ? " — have you run supabase-booth.sql yet?" : "";
      toast("Couldn't load: " + (e.message || e) + hint, 8000);
    } finally {
      $("refreshBtn").disabled = false;
    }
  }
  $("refreshBtn").addEventListener("click", () => { urls.clear(); loadAll(); });

  function render() {
    // summary
    const vidBytes = videos.reduce((s, v) => s + (Number(v.size_bytes) || 0), 0);
    const vidSecs = videos.reduce((s, v) => s + (Number(v.duration_seconds) || 0), 0);
    $("statPhotos").textContent = photos.length;
    $("statVideos").textContent = videos.length;
    $("statMinutes").textContent = (vidSecs / 60).toFixed(1);
    $("statStorage").textContent = fmtBytes(vidBytes);
    $("storageMeter").style.width = Math.min(100, (vidBytes / FREE_PLAN_BYTES) * 100) + "%";
    $("tabPhotoCount").textContent = `(${photos.length})`;
    $("tabVideoCount").textContent = `(${videos.length})`;

    // photos
    const pg = $("photoGrid");
    pg.innerHTML = photos.length ? "" : `<div class="empty">Belum ada photo strip lagi.</div>`;
    photos.forEach((p) => {
      const el = document.createElement("div");
      el.className = "card item";
      el.innerHTML = `
        <div class="media"><img loading="lazy" alt="" src="${escapeHtml(urls.get(keyOf(p)) || "")}" /></div>
        <div class="info"><b>${p.photo_count} photo${p.photo_count > 1 ? "s" : ""}</b><div class="muted">${escapeHtml(fmtTime(p.captured_at))}</div></div>
        <div class="actions">
          <button class="btn primary" data-dl>⬇️ Download</button>
          <button class="btn" data-del>🗑️</button>
        </div>`;
      el.querySelector("img").addEventListener("click", () => openLightbox(urls.get(keyOf(p))));
      el.querySelector("[data-dl]").addEventListener("click", () => downloadOne(p, "photo").catch(dlFailed));
      el.querySelector("[data-del]").addEventListener("click", () => deleteOne(p, "booth_photos"));
      pg.appendChild(el);
    });

    // videos
    const vg = $("videoGrid");
    vg.innerHTML = videos.length ? "" : `<div class="empty">Belum ada video lagi.</div>`;
    videos.forEach((v) => {
      const el = document.createElement("div");
      el.className = "card item";
      const dur = v.duration_seconds ? `${Math.round(v.duration_seconds)}s · ` : "";
      el.innerHTML = `
        <div class="media"><video controls playsinline preload="metadata" src="${escapeHtml(urls.get(keyOf(v)) || "")}"></video></div>
        <div class="info"><b>${escapeHtml(v.guest_name || "Ucapan video")}</b>
          <div class="muted">${escapeHtml(fmtTime(v.captured_at))} · ${dur}${fmtBytes(v.size_bytes)}</div></div>
        <div class="actions">
          <button class="btn primary" data-dl>⬇️ Download</button>
          <button class="btn" data-del>🗑️</button>
        </div>`;
      el.querySelector("[data-dl]").addEventListener("click", () => downloadOne(v, "video").catch(dlFailed));
      el.querySelector("[data-del]").addEventListener("click", () => deleteOne(v, "booth_videos"));
      vg.appendChild(el);
    });
  }

  // ---------------------------------------------------------------
  // lightbox
  // ---------------------------------------------------------------
  function openLightbox(url) {
    $("lightbox").querySelector("img").src = url;
    $("lightbox").classList.add("active");
  }
  $("lightbox").addEventListener("click", () => $("lightbox").classList.remove("active"));

  // ---------------------------------------------------------------
  // download
  // ---------------------------------------------------------------
  function fileNameFor(row, kind) {
    const ext = row.storage_path.split(".").pop();
    if (kind === "photo") return `photostrip_${stamp(row.captured_at)}.${ext}`;
    const who = safeName(row.guest_name);
    return `video_${stamp(row.captured_at)}${who ? "_" + who : ""}.${ext}`;
  }

  function dlFailed(e) { toast("Download failed: " + (e.message || e), 6000); }

  async function downloadOne(row, kind) {
    const { data, error } = await supabase.storage.from(bucketOf(row)).download(row.storage_path);
    if (error) throw error;
    const a = document.createElement("a");
    const url = URL.createObjectURL(data);
    a.href = url;
    a.download = fileNameFor(row, kind);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // One file after another (Chrome asks once to "allow multiple
  // downloads" — tap Allow). Avoids building a giant ZIP in memory,
  // which would crash a phone with 1 GB of videos.
  $("dlAllBtn").addEventListener("click", async () => {
    const isPhotos = activeTab === "photosPanel";
    const list = isPhotos ? photos : videos;
    if (!list.length) return toast("Nothing to download yet.");
    const total = list.reduce((s, r) => s + (Number(r.size_bytes) || 0), 0);
    const sizeTxt = isPhotos ? "" : ` (~${fmtBytes(total)})`;
    if (!confirm(`Download ${list.length} ${isPhotos ? "photo strips" : "videos"}${sizeTxt}?\n\nIf Chrome asks to allow multiple downloads, tap Allow.`)) return;
    const prog = $("progress");
    prog.classList.add("active");
    $("dlAllBtn").disabled = true;
    let failed = 0;
    for (let i = 0; i < list.length; i++) {
      prog.textContent = `Downloading ${i + 1} / ${list.length}…`;
      try { await downloadOne(list[i], isPhotos ? "photo" : "video"); } catch (e) { failed++; console.error(e); }
      await new Promise((r) => setTimeout(r, 400));
    }
    prog.classList.remove("active");
    $("dlAllBtn").disabled = false;
    toast(failed ? `Done, but ${failed} failed — try again for those.` : "All downloaded ✓", 6000);
  });

  // ---------------------------------------------------------------
  // delete
  // ---------------------------------------------------------------
  async function deleteOne(row, table) {
    if (!confirm("Delete this permanently? This can't be undone.")) return;
    try {
      const { error: sErr } = await supabase.storage.from(bucketOf(row)).remove([row.storage_path]);
      if (sErr) throw sErr;
      const { error: tErr } = await supabase.from(table).delete().eq("id", row.id);
      if (tErr) throw tErr;
      if (table === "booth_photos") photos = photos.filter((r) => r.id !== row.id);
      else videos = videos.filter((r) => r.id !== row.id);
      render();
      toast("Deleted.");
    } catch (e) {
      toast("Couldn't delete: " + (e.message || e), 6000);
    }
  }

  // ---------------------------------------------------------------
  // boot
  // ---------------------------------------------------------------
  supabase.auth.getSession().then(({ data: { session } }) => { if (session) enterApp(); });
})();
