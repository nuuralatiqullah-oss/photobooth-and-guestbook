# Photobooth & Video Guestbook

A wedding kiosk for one tablet with two choices:

| | 📷 **Photo** | 🎥 **Video** |
|---|---|---|
| What the guest does | Picks 1–4 photos → countdown → preview → **Print** | Types their name (optional) → records up to **30 s** → preview → **Save** |
| Printed? | Yes, a photobooth strip on the receipt printer | No |
| Saved to | Supabase `booth-media/photos/` + `booth_photos` table | Supabase `booth-media/videos/` + `booth_videos` table |
| Who can see it | Admin only (`admin.html`) | Admin only (`admin.html`) |

It uses the **same Supabase project** as the disposable-camera app. Nothing in
that app changes; this repo only adds two new tables and one new storage bucket.

## Pages

| Page | Who uses it |
|---|---|
| `index.html` | The booth, full-screen on the tablet |
| `admin.html` | You: view, play, download and delete photo strips & videos |

## How saving works (save on the tablet first, then upload)

1. When a guest taps **Print** or **Save**, the file is stored **on the tablet
   first** (inside Chrome's storage, IndexedDB). That's instant and works with
   no internet.
2. A background uploader sends it to Supabase. The tablet copy is deleted only
   after Supabase confirms **both** the file and its database row.
3. If the Wi‑Fi drops, items wait and retry automatically every 15 seconds and
   as soon as the connection comes back.
4. The home screen shows the status: **✅ Semua dah upload** (all uploaded) or
   **⏳ 3 menunggu upload** (3 waiting).

> ⚠️ **On the day, never clear Chrome's data/history on the booth tablet** until
> the booth shows **✅ Semua dah upload**. Waiting items live in Chrome's storage.
> After the event, keep the booth page open on Wi‑Fi until it says all uploaded.

A photo is saved **before** printing, so a printer jam never loses a photo.

---

## Setup

### 1. Database: run the SQL (once)
Supabase Dashboard → **SQL Editor** → New query → paste all of
[`supabase-booth.sql`](supabase-booth.sql) → **Run**.

This creates the private `booth-media` bucket, the `booth_photos` and
`booth_videos` tables, and their access rules: the booth can upload only, and
only the signed-in admin can view, download or delete.

### 2. Turn on GitHub Pages (once)
Repo → **Settings → Pages → Source: GitHub Actions**. Every push to `main`
deploys automatically. The site will be at
`https://<your-github-username>.github.io/photobooth-and-guestbook/`.

### 3. Photo strip footer text
By default the strip footer uses the **caption lines you already set** in the
disposable-camera admin page (⚙️ Event Settings), plus the date. To use
different text for the booth only, fill in `STRIP_LINE1..3` in
[`assets/config.js`](assets/config.js). A `♥` draws as a small heart. Set a
fixed date with `STRIP_DATE`, or `false` to hide it.

### 4. Set up the tablet
1. Open `…/photobooth-and-guestbook/index.html` in **Chrome** (not an in‑app
   browser; WebUSB printing only works in Chrome on Android).
2. Allow **Camera** and **Microphone** when asked. Do one test video to
   trigger both prompts.
3. Chrome menu → **Add to Home screen / Install**, then open it from that icon
   so it runs full-screen.
4. Plug in the printer (USB OTG), then **long-press the "Photobooth" title for
   1.5 s** to open the hidden settings → **Connect Printer** → pick the
   printer → **Test print**.
   After this first time, the printer reconnects automatically.
5. Settings (Android): turn off auto screen-lock/sleep, and turn on
   **Screen pinning** (Settings → Security → App pinning) so guests can't leave
   the booth.

### Hidden settings (long-press the title on the home screen)
- Printer status, **Connect Printer**, **Test print**
- How many items are still waiting to upload, plus **Upload now**
- Full screen and reload

---

## Settings you might tweak (`assets/config.js`)

| Setting | Default | Notes |
|---|---|---|
| `VIDEO_MAX_SECONDS` | `30` | Recording stops automatically |
| `VIDEO_WIDTH` × `VIDEO_HEIGHT` | `1280 × 720` | 720p |
| `VIDEO_BITS_PER_SECOND` | `2500000` | About 9–10 MB per 30 s clip |
| `PHOTO_COUNTDOWN_SECONDS` | `3` | |
| `MIRROR_CAMERA` | `true` | Saved photos match the mirror-like preview |
| `PRINT_WIDTH_DOTS` | `576` | 80 mm paper; use `384` for 58 mm |
| `PRINT_ROTATION_DEGREES` | `0` | Try `180`/`90`/`270` if a print comes out rotated |
| `IDLE_RESET_SECONDS` | `60` | Back to home if a guest walks away mid‑way |

## Storage

- A 30-second 720p video is about **6–10 MB**, so the Supabase **free 1 GB**
  holds roughly **100–150 videos** (plus the photo strips, ~0.2 MB each). The
  admin page shows how much video storage is used.
- If you expect more, upgrade to Supabase Pro for the wedding month, download
  everything with **Download all** on the admin page, then downgrade.

## Hardware tips

- **Power:** the printer uses the tablet's only USB‑C port, so get an OTG
  adapter **with charging pass-through** or the tablet's battery will run down
  during a long reception.
- **Sound:** wedding halls are loud. A clip-on or USB-C mic (through a hub)
  makes the messages much clearer.
- **Light:** a ring light behind the tablet, facing the guests.
- **Height:** put the tablet at face height.

## Files

```
index.html             booth (home, photobooth, video guestbook)
admin.html             admin gallery
supabase-booth.sql     run once in Supabase
manifest.json          full-screen "Add to Home screen"
assets/config.js       Supabase keys + settings
assets/booth.js        booth screens & flow
assets/strip.js        photo strip layout (colour + print versions)
assets/printer.js      WebUSB + ESC/POS printing and dithering
assets/upload-queue.js save-on-tablet-then-upload queue
assets/admin.js        admin gallery logic
assets/theme.css       shared cream & gold theme
```
