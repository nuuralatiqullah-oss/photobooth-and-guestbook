# Photobooth & Video Guestbook

A wedding kiosk for one tablet with two choices:

| | 📷 **Photo** | 🎥 **Video** |
|---|---|---|
| What the guest does | Picks 1–4 photos → countdown → preview → **Print** | Taps Video → records up to **30 s** → preview → **Save** |
| Printed? | Yes, a photobooth strip on the receipt printer | No |
| Download? | Yes: a **QR code** appears after Print (even if the printer isn't connected) | No |
| Saved to | Supabase `booth-media/photos/` + `booth_photos` table | Supabase `booth-media/videos/` + `booth_videos` table |
| Who can see it | Admin only (`admin.html`) | Admin only (`admin.html`) |

It uses the **same Supabase project** as the disposable-camera app. Nothing in
that app changes; this repo only adds two new tables and one new storage bucket.

## Pages

| Page | Who uses it |
|---|---|
| `index.html` | The booth, full-screen on the tablet |
| `admin.html` | You: view, play, download and delete photo strips & videos |
| `photo.html` | Guests: opens from the QR code, shows their strip with Download / Save to Photos |
| `settings.html` | You: language, photo strip design, video length, printer options (admin → ⚙️ Settings) |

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

### QR download
After a guest taps **Print**, a QR code appears next to the printing message
and stays on the thank-you screen (30 s by default). It also appears when the
printer isn't connected, so guests can always get their strip. Scanning it opens
`photo.html`, which shows the strip with **Download** and, on phones that
support it, **Save to Photos**. If the strip is still uploading, the page waits
and updates by itself. Photos upload before videos, so this is usually just a
few seconds.

Strips for QR download live in the **public** `booth-share` bucket. Every file
name contains a random 36-character id, so a link can't be guessed and the bucket
can't be listed; only the person holding the QR link can open that strip. Turn
QR download off on the Settings page to keep strips private (they then go to
the private `booth-media` bucket). Videos are always private.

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

### 3. Settings page
Open **admin.html → ⚙️ Settings** (same login). Everything is saved in
Supabase (`booth_settings` table), so you can change it from your phone: the
booth tablet picks up changes within a minute (or as soon as it returns to the
home screen; it never interrupts a guest), and remembers them offline.

| Section | What you can change |
|---|---|
| 🌐 General | Language (Bahasa + English / Bahasa only / English only), home title, show Photo and/or Video buttons, idle reset time, thank-you screen time |
| 📷 Photo strip | Footer text (same as the disposable camera's Event Settings, or custom), date (today / custom / hidden), colour theme, font, which photo counts guests can pick (1–4), countdown, pause between photos, preview before printing, mirror, number of copies |
| 🎥 Video | Maximum length (10–60 s), countdown, quality (720p / 480p) with a storage estimate |
| 🖨️ Printer | Paper width (80 / 58 mm), rotation, blank feed before cutting, auto cutter |

The page shows a live preview of the strip, both the saved colour version and
the printed black & white version.

> If you ran `supabase-booth.sql` before, **run it again** whenever this repo
> adds something to it (Settings page, QR download). It's safe to re-run.

### 4. Set up the tablet
1. Open `…/photobooth-and-guestbook/index.html` in **Chrome** (not an in‑app
   browser; WebUSB printing only works in Chrome on Android).
2. Allow **Camera** and **Microphone** when asked. Do one test video to
   trigger both prompts.
3. Chrome menu → **Add to Home screen / Install**, then open it from that icon
   so it runs full-screen.
4. Plug in the printer (USB OTG), then tap **⚙️** (top-right of the home
   screen) → **Connect Printer** → pick the printer → **Test print**.
   After this first time, the printer reconnects automatically.
5. Settings (Android): turn off auto screen-lock/sleep, and turn on
   **Screen pinning** (Settings → Security → App pinning) so guests can't leave
   the booth.

### Settings on the booth itself (⚙️ button, top-right of the home screen)
Tap ⚙️ (or long-press the title for 1.5 s) to open the host panel:
- Printer status, **Connect Printer**, **Test print**
- How many items are still waiting to upload, plus **Upload now**
- Full screen and reload
- **⚙️ Edit all settings**: the full Settings page right on the tablet. It
  asks for the admin login every time and signs out when you close it, so the
  login is never saved on the booth.

---

## `assets/config.js`

Holds the Supabase URL/key and the **starting defaults** for every setting.
Once you save on the Settings page, those saved values win.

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
photo.html             guest download page (QR code)
supabase-booth.sql     run once in Supabase
manifest.json          full-screen "Add to Home screen"
assets/config.js       Supabase keys + settings
settings.html          settings page
assets/settings-core.js  settings defaults + Malay/English text
assets/settings-page.js  settings page logic
assets/booth.js        booth screens & flow
assets/strip.js        photo strip layout (colour + print versions)
assets/printer.js      WebUSB + ESC/POS printing and dithering
assets/upload-queue.js save-on-tablet-then-upload queue
assets/vendor/qrcode.js  QR code generator (Kazuhiko Arase, MIT licence)
assets/admin.js        admin gallery logic
assets/theme.css       shared cream & gold theme
```
