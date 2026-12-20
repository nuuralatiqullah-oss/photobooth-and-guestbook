// ============================================================
// printer.js — WebUSB + ESC/POS receipt printer, and the photo ->
// 1-bit dithered bitmap pipeline. Ported from the disposable-camera
// print kiosk (kiosk.js), which was tuned with real test prints on the
// Citizen CT-S310II.
//
// Exposes window.BoothPrinter.
// ============================================================
(function () {
  "use strict";

  const AUTO_BRIGHTEN_TARGET_MEAN = 120;
  const AUTO_BRIGHTEN_MIN_GAMMA = 0.5;

  // ---------------------------------------------------------------
  // USB connection
  // ---------------------------------------------------------------
  const listeners = new Set();
  const Printer = {
    device: null,
    epOut: null,
    supported: "usb" in navigator,

    onStatus(fn) { listeners.add(fn); fn(this.status()); },
    status() {
      if (!this.supported) return { connected: false, text: "WebUSB tak disokong (guna Chrome Android)" };
      if (this.device) return { connected: true, text: this.device.productName || "Printer disambung" };
      return { connected: false, text: "Printer belum disambung" };
    },
    _emit() { const s = this.status(); listeners.forEach((fn) => fn(s)); },

    // Must be called from a tap (browser rule for the USB picker).
    async connectPicker() {
      if (!this.supported) throw new Error("This browser doesn't support WebUSB. Use Chrome on Android.");
      const device = await navigator.usb.requestDevice({ filters: [] });
      await this._open(device);
    },

    // Re-opens a printer that was already allowed before — no picker.
    async tryReconnectSilently() {
      if (!this.supported) return false;
      if (this.device) return true;
      const devices = await navigator.usb.getDevices();
      for (const d of devices) {
        try { await this._open(d); return true; } catch (e) { console.warn("USB reconnect failed", e); }
      }
      return false;
    },

    async _open(device) {
      if (!device.opened) await device.open();
      if (device.configuration === null) await device.selectConfiguration(1);
      let iface = null, ep = null;
      outer: for (const cfg of device.configurations) {
        for (const i of cfg.interfaces) {
          for (const alt of i.alternates) {
            const out = alt.endpoints.find((e) => e.direction === "out");
            if (out) { iface = i.interfaceNumber; ep = out.endpointNumber; break outer; }
          }
        }
      }
      if (iface === null) throw new Error("No printable USB endpoint found on that device.");
      try { await device.claimInterface(iface); } catch (e) {
        // Already claimed by this page (e.g. reconnect) is fine.
        if (!/already claimed/i.test(e.message || "")) throw e;
      }
      this.device = device;
      this.epOut = ep;
      this._emit();
    },

    async sendRaw(bytes) {
      if (!this.device) throw new Error("Printer not connected.");
      const CHUNK = 4096;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        const r = await this.device.transferOut(this.epOut, bytes.subarray(i, i + CHUNK));
        if (r.status !== "ok") throw new Error("USB transfer failed: " + r.status);
      }
    },
  };

  if (Printer.supported) {
    navigator.usb.addEventListener("disconnect", (ev) => {
      if (Printer.device && ev.device === Printer.device) { Printer.device = null; Printer._emit(); }
    });
    navigator.usb.addEventListener("connect", () => { Printer.tryReconnectSilently(); });
  }

  // ---------------------------------------------------------------
  // Image processing
  // ---------------------------------------------------------------
  function stretchContrast(gray, idxs) {
    const vals = new Float32Array(idxs.length);
    for (let i = 0; i < idxs.length; i++) vals[i] = gray[idxs[i]];
    vals.sort();
    const lo = vals[Math.floor(vals.length * 0.01)];
    const hi = vals[Math.floor(vals.length * 0.99)];
    const range = hi - lo;
    if (range < 1) return;
    for (let i = 0; i < idxs.length; i++) {
      const p = idxs[i];
      gray[p] = Math.max(0, Math.min(255, ((gray[p] - lo) / range) * 255));
    }
  }

  function autoBrighten(gray, idxs) {
    let sum = 0;
    for (let i = 0; i < idxs.length; i++) sum += gray[idxs[i]];
    const mean = sum / idxs.length;
    if (mean >= AUTO_BRIGHTEN_TARGET_MEAN) return;
    let gamma = Math.log(AUTO_BRIGHTEN_TARGET_MEAN / 255) / Math.log(Math.max(mean, 2) / 255);
    gamma = Math.max(AUTO_BRIGHTEN_MIN_GAMMA, Math.min(1, gamma));
    for (let i = 0; i < idxs.length; i++) {
      const p = idxs[i];
      gray[p] = 255 * Math.pow(gray[p] / 255, gamma);
    }
  }

  function ditherAtkinson(gray, w, h) {
    const bits = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const old = gray[idx];
        const nv = old < 128 ? 0 : 255;
        bits[idx] = nv === 0 ? 1 : 0;
        const err = (old - nv) / 8;
        if (x + 1 < w) gray[idx + 1] += err;
        if (x + 2 < w) gray[idx + 2] += err;
        if (y + 1 < h) {
          if (x > 0) gray[idx + w - 1] += err;
          gray[idx + w] += err;
          if (x + 1 < w) gray[idx + w + 1] += err;
        }
        if (y + 2 < h) gray[idx + 2 * w] += err;
      }
    }
    return bits;
  }

  // canvas: a print-width canvas (white background, black text, photos).
  // photoRects: [{x,y,w,h}] in canvas pixels — each photo gets its own
  // contrast stretch + dark-photo brightening, so one bright photo in a
  // strip doesn't wash out the others, and the plain white/black footer
  // text stays crisp.
  function canvasToBits(canvas, photoRects) {
    const w = canvas.width, h = canvas.height;
    const data = canvas.getContext("2d").getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w * h);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      gray[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    for (const r of photoRects) {
      const idxs = new Uint32Array(r.w * r.h);
      let k = 0;
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) idxs[k++] = y * w + x;
      stretchContrast(gray, idxs);
      autoBrighten(gray, idxs);
    }
    return { width: w, height: h, bits: ditherAtkinson(gray, w, h) };
  }

  function rotateBits(image, degrees) {
    const { width: w, height: h, bits } = image;
    if (!degrees) return image;
    if (degrees === 180) {
      const out = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) out[i] = bits[w * h - 1 - i];
      return { width: w, height: h, bits: out };
    }
    const nw = h, nh = w, out = new Uint8Array(nw * nh);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const nx = degrees === 90 ? h - 1 - y : y;
      const ny = degrees === 90 ? x : w - 1 - x;
      out[ny * nw + nx] = bits[y * w + x];
    }
    return { width: nw, height: nh, bits: out };
  }

  function bitsToDataUrl(image) {
    const { width: w, height: h, bits } = image;
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    const out = ctx.createImageData(w, h);
    for (let p = 0; p < w * h; p++) {
      const v = bits[p] ? 0 : 255;
      out.data[p * 4] = out.data[p * 4 + 1] = out.data[p * 4 + 2] = v;
      out.data[p * 4 + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
    return c.toDataURL("image/png");
  }

  function buildEscPosJob(image, { maxBandHeight = 256, cut = true, feedLines = 4 } = {}) {
    const { width, height, bits } = image;
    const bytesPerRow = Math.ceil(width / 8);
    const chunks = [new Uint8Array([0x1b, 0x40])]; // ESC @ (reset)
    for (let start = 0; start < height; start += maxBandHeight) {
      const bh = Math.min(maxBandHeight, height - start);
      const header = new Uint8Array([0x1d, 0x76, 0x30, 0x00,
        bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, bh & 0xff, (bh >> 8) & 0xff]); // GS v 0
      const data = new Uint8Array(bytesPerRow * bh);
      for (let row = 0; row < bh; row++) {
        const sy = start + row;
        for (let bx = 0; bx < bytesPerRow; bx++) {
          let b = 0;
          for (let bit = 0; bit < 8; bit++) {
            const x = bx * 8 + bit;
            if (x < width && bits[sy * width + x]) b |= 0x80 >> bit;
          }
          data[row * bytesPerRow + bx] = b;
        }
      }
      chunks.push(header, data);
    }
    chunks.push(new Uint8Array([0x1b, 0x64, feedLines])); // ESC d n (feed)
    if (cut) chunks.push(new Uint8Array([0x1d, 0x56, 0x01])); // GS V 1 (partial cut)
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }

  // Full pipeline: print canvas -> dithered bits -> preview + ESC/POS bytes.
  // opts: { rotation: 0|90|180|270, feedLines, cut }
  function preparePrint(canvas, photoRects, opts = {}) {
    const raw = canvasToBits(canvas, photoRects);
    const image = rotateBits(raw, opts.rotation || 0);
    return {
      previewUrl: bitsToDataUrl(image),
      job: buildEscPosJob(image, {
        cut: opts.cut !== false,
        feedLines: opts.feedLines == null ? 4 : opts.feedLines,
      }),
    };
  }

  window.BoothPrinter = { Printer, preparePrint };
})();
