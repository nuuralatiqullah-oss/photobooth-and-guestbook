// ============================================================
// strip.js — lays out 1-4 photos as a vertical photobooth strip with
// the couple's caption + date in the footer.
//
// The same layout is drawn twice:
//   * colour, high-res  -> saved to Supabase (what the admin downloads)
//   * black & white, exactly printer width -> sent to the receipt printer
//
// Exposes window.BoothStrip.
// ============================================================
(function () {
  "use strict";

  const CAPTION_FONT = "'Caveat', 'Great Vibes', cursive";
  const DATE_FONT = "'Poppins', sans-serif";

  let fontsPromise = null;
  function ensureFonts() {
    if (fontsPromise) return fontsPromise;
    if (!document.fonts || !document.fonts.load) return (fontsPromise = Promise.resolve());
    fontsPromise = Promise.all([
      document.fonts.load("700 40px 'Caveat'"),
      document.fonts.load("600 24px 'Caveat'"),
      document.fonts.load("500 20px 'Poppins'"),
    ]).then(() => document.fonts.ready).catch(() => {});
    return fontsPromise;
  }

  // Hand-drawn heart instead of the "♥" glyph (renders the same on every
  // device, never turns into a red emoji). Same as the camera app.
  function drawHeart(ctx, cx, topY, size) {
    const t = size * 0.3;
    ctx.beginPath();
    ctx.moveTo(cx, topY + t);
    ctx.bezierCurveTo(cx, topY, cx - size / 2, topY, cx - size / 2, topY + t);
    ctx.bezierCurveTo(cx - size / 2, topY + (size + t) / 2, cx, topY + (size + t) / 2, cx, topY + size);
    ctx.bezierCurveTo(cx, topY + (size + t) / 2, cx + size / 2, topY + (size + t) / 2, cx + size / 2, topY + t);
    ctx.bezierCurveTo(cx + size / 2, topY, cx, topY, cx, topY + t);
    ctx.closePath();
    ctx.fill();
  }

  function drawLine(ctx, text, cx, baseline, size) {
    const i = text.indexOf("♥");
    if (i === -1) {
      ctx.textAlign = "center";
      ctx.fillText(text, cx, baseline);
      return;
    }
    const before = text.slice(0, i), after = text.slice(i + 1);
    const hs = size * 0.62, gap = hs * 1.25;
    ctx.textAlign = "left";
    const bw = ctx.measureText(before).width, aw = ctx.measureText(after).width;
    const x0 = cx - (bw + gap + aw) / 2;
    ctx.fillText(before, x0, baseline);
    ctx.fillText(after, x0 + bw + gap, baseline);
    drawHeart(ctx, x0 + bw + gap / 2, baseline - size * 0.62, hs);
    ctx.textAlign = "center";
  }

  function formatDate(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getDate())} . ${p(d.getMonth() + 1)} . ${d.getFullYear()}`;
  }

  // photos: array of canvases (already cropped 4:3)
  // opts: { width, forPrint, lines: [l1,l2,l3], date: string|"" }
  function compose(photos, opts) {
    const W = Math.round(opts.width);
    const forPrint = !!opts.forPrint;
    const lines = (opts.lines || []).map((s) => (s || "").trim());
    const dateText = opts.date || "";
    const hasCaption = lines.some(Boolean);

    const m = Math.round(W * 0.06);
    const gap = Math.round(W * 0.035);
    const pw = W - 2 * m;
    const ph = Math.round((pw * 3) / 4);
    const n = photos.length;

    // footer items, top to bottom
    const items = [];
    if (lines[0]) items.push({ text: lines[0], size: W * 0.062, weight: 600, font: CAPTION_FONT, tone: "soft" });
    if (lines[1]) items.push({ text: lines[1], size: W * 0.105, weight: 700, font: CAPTION_FONT, tone: "main" });
    if (lines[2]) items.push({ text: lines[2], size: W * 0.056, weight: 600, font: CAPTION_FONT, tone: "soft" });
    if (dateText) items.push({ text: dateText, size: W * 0.036, weight: 500, font: DATE_FONT, tone: "soft", spacing: true });
    const itemsH = items.reduce((s, it) => s + it.size * 1.22, 0);
    const footerH = items.length ? Math.round(itemsH + m * 1.6) : m;

    const H = m + n * ph + (n - 1) * gap + footerH;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d");

    ctx.fillStyle = forPrint ? "#fff" : "#faf5ea";
    ctx.fillRect(0, 0, W, H);

    const rects = [];
    photos.forEach((p, i) => {
      const x = m, y = m + i * (ph + gap);
      if (!forPrint) {
        ctx.save();
        ctx.shadowColor = "rgba(0,0,0,.16)";
        ctx.shadowBlur = Math.max(4, W * 0.008);
        ctx.shadowOffsetY = Math.max(1, W * 0.003);
        ctx.fillStyle = "#000";
        ctx.fillRect(x, y, pw, ph);
        ctx.restore();
      }
      ctx.drawImage(p, 0, 0, p.width, p.height, x, y, pw, ph);
      rects.push({ x, y, w: pw, h: ph });
    });

    if (items.length) {
      const top = m + n * ph + (n - 1) * gap;
      let y = top + (footerH - itemsH) / 2;
      ctx.textBaseline = "alphabetic";
      for (const it of items) {
        const size = Math.round(it.size);
        y += size * 1.0;
        ctx.font = `${it.weight} ${size}px ${it.font}`;
        ctx.fillStyle = forPrint ? "#000" : it.tone === "main" ? "#3a2a1e" : "#8a7358";
        drawLine(ctx, it.text, W / 2, y, size);
        y += size * 0.22;
      }
    }
    if (!hasCaption && !dateText) { /* plain strip, nothing else to draw */ }

    return { canvas: c, photoRects: rects };
  }

  // Crops the live <video> frame to 4:3 (centre), optionally mirrored.
  function captureFrame(video, mirror) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) throw new Error("Camera not ready yet.");
    let sw = vw, sh = Math.round((vw * 3) / 4);
    if (sh > vh) { sh = vh; sw = Math.round((vh * 4) / 3); }
    const sx = Math.round((vw - sw) / 2), sy = Math.round((vh - sh) / 2);
    const c = document.createElement("canvas");
    c.width = sw;
    c.height = sh;
    const ctx = c.getContext("2d");
    if (mirror) { ctx.translate(sw, 0); ctx.scale(-1, 1); }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
    return c;
  }

  window.BoothStrip = { compose, captureFrame, ensureFonts, formatDate };
})();
