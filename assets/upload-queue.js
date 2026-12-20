// ============================================================
// upload-queue.js — "save on the tablet first, upload after".
//
// Every photo strip / video is first written into IndexedDB (Chrome's
// own storage on the tablet). That's instant and needs no internet, so
// the guest is never left waiting. A background loop then uploads each
// item to Supabase (file -> storage bucket, then a row in the table) and
// only deletes the tablet copy once BOTH steps are confirmed.
//
// If the Wi-Fi drops, items simply wait and are retried automatically.
// Safe against retries: each item has a fixed id/path, so a retry after
// a half-finished upload can't create duplicates.
//
// Exposes window.UploadQueue.
// ============================================================
(function () {
  "use strict";

  const DB_NAME = "photobooth-queue";
  const STORE = "items";
  const RETRY_EVERY_MS = 15000;

  let dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function tx(mode, fn) {
    return openDb().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let result;
      Promise.resolve(fn(store)).then((r) => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error("IndexedDB transaction aborted"));
    }));
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  const put = (item) => tx("readwrite", (s) => reqToPromise(s.put(item)));
  const remove = (id) => tx("readwrite", (s) => reqToPromise(s.delete(id)));
  const getAll = () => tx("readonly", (s) => reqToPromise(s.getAll()));

  // ---------------------------------------------------------------
  let supabase = null;
  let bucket = null;
  let running = false;
  let lastError = null;
  const listeners = new Set();
  const uploadedListeners = new Set();

  async function emit() {
    let items = [];
    try { items = await getAll(); } catch (e) { /* ignore */ }
    const state = {
      pending: items.length,
      photos: items.filter((i) => i.kind === "photo").length,
      videos: items.filter((i) => i.kind === "video").length,
      uploading: running,
      online: navigator.onLine,
      lastError,
    };
    listeners.forEach((fn) => fn(state));
  }

  function isDuplicateError(err) {
    if (!err) return false;
    const msg = String(err.message || err.error || "") + " " + String(err.statusCode || err.code || "");
    return /duplicate|already exists|23505|409/i.test(msg);
  }

  async function uploadOne(item) {
    // 1) the file
    const { error: upErr } = await supabase.storage.from(item.bucket || bucket).upload(item.path, item.blob, {
      contentType: item.mime,
      upsert: false,
      cacheControl: "3600",
    });
    // "Already exists" = a previous attempt got the file up but died
    // before the table row was written. The file is there — carry on.
    if (upErr && !isDuplicateError(upErr)) throw upErr;

    // 2) the table row
    const { error: rowErr } = await supabase.from(item.table).insert(item.row);
    if (rowErr && !isDuplicateError(rowErr)) throw rowErr;
  }

  async function processQueue() {
    if (running || !supabase) return;
    running = true;
    emit();
    try {
      // Photos first: they're small, and a guest may be waiting to
      // download theirs via the QR code. Then oldest first.
      const rank = (i) => (i.kind === "photo" ? 0 : 1);
      const items = (await getAll()).sort((a, b) => rank(a) - rank(b) || a.queuedAt - b.queuedAt);
      for (const item of items) {
        if (!navigator.onLine) break;
        try {
          await uploadOne(item);
          await remove(item.id);
          lastError = null;
          uploadedListeners.forEach((fn) => { try { fn(item.id, item); } catch (e) { /* ignore */ } });
        } catch (e) {
          console.warn("Upload failed, will retry", item.id, e);
          lastError = e.message || String(e);
          item.attempts = (item.attempts || 0) + 1;
          item.lastError = lastError;
          try { await put(item); } catch (e2) { /* ignore */ }
          break; // probably a connection problem — wait for the next round
        }
        emit();
      }
    } finally {
      running = false;
      emit();
    }
  }

  window.UploadQueue = {
    init(supabaseClient, bucketName) {
      supabase = supabaseClient;
      bucket = bucketName;
      // Ask Chrome not to evict our storage under disk pressure.
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      window.addEventListener("online", () => { emit(); processQueue(); });
      window.addEventListener("offline", emit);
      setInterval(processQueue, RETRY_EVERY_MS);
      processQueue();
    },

    // item: { id, kind: "photo"|"video", blob, mime, path, table, row, bucket? }
    async add(item) {
      item.queuedAt = Date.now();
      item.attempts = 0;
      await put(item);
      emit();
      processQueue();
    },

    onChange(fn) { listeners.add(fn); emit(); },
    // called with (id, item) each time an item is fully uploaded
    onUploaded(fn) { uploadedListeners.add(fn); },
    // true while the item is still waiting on this tablet
    async isQueued(id) {
      try { return !!(await tx("readonly", (st) => reqToPromise(st.get(id)))); } catch (e) { return false; }
    },
    flush: processQueue,
  };
})();
