-- ============================================================
-- Photobooth & Video Guestbook — Supabase setup
--
-- Run ONCE in your EXISTING Supabase project (the same one the
-- disposable-camera app uses):
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
--
-- Safe to run again: everything uses "if not exists" / "drop ... if
-- exists", so re-running just re-applies the same settings.
--
-- What it adds (nothing existing is changed):
--   * storage bucket  "booth-media"   (private)
--       photos/...  -> photo strips (JPEG)
--       videos/...  -> video messages (MP4 or WebM)
--   * table public.booth_photos
--   * table public.booth_videos
--   * table public.booth_settings  (Settings page)
--   * storage bucket  "booth-share"   (PUBLIC, photo strips for QR download)
--
-- Who can do what:
--   * The booth tablet (anonymous, not signed in) can only UPLOAD.
--     It can never list, view, download or delete anything.
--   * The admin (signed in on admin.html with your existing admin
--     account) can view, download and delete everything.
-- ============================================================


-- 1. Storage bucket ---------------------------------------------
-- 60 MB per-file cap: a 30-second 720p video is ~6-10 MB, so this is
-- plenty of headroom while still stopping anything absurd. Note the
-- Supabase FREE plan has its own 50 MB per-file limit regardless.
insert into storage.buckets (id, name, public, file_size_limit)
values ('booth-media', 'booth-media', false, 62914560)
on conflict (id) do nothing;


-- 2. Tables -----------------------------------------------------
-- The booth generates each row's id itself (same id as the queued item
-- on the tablet), so if an upload is retried after a dropped
-- connection the second insert hits the primary key instead of
-- creating a duplicate row.

create table if not exists public.booth_photos (
  id uuid primary key,
  storage_path text not null,
  photo_count smallint not null default 1,
  captured_at timestamptz not null default now(),  -- when the guest took it (tablet clock)
  created_at timestamptz not null default now()    -- when it reached Supabase
);
create index if not exists booth_photos_created_at_idx on public.booth_photos (created_at desc);

create table if not exists public.booth_videos (
  id uuid primary key,
  storage_path text not null,
  guest_name text,
  duration_seconds real,
  mime_type text,
  size_bytes bigint,
  captured_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists booth_videos_created_at_idx on public.booth_videos (created_at desc);

alter table public.booth_photos enable row level security;
alter table public.booth_videos enable row level security;


-- 3. Table policies ---------------------------------------------
-- Booth (anon): insert only.
drop policy if exists "booth can insert photos" on public.booth_photos;
create policy "booth can insert photos"
  on public.booth_photos for insert to anon
  with check (true);

drop policy if exists "booth can insert videos" on public.booth_videos;
create policy "booth can insert videos"
  on public.booth_videos for insert to anon
  with check (true);

-- Admin (signed in): read + delete.
drop policy if exists "admin can read booth photos" on public.booth_photos;
create policy "admin can read booth photos"
  on public.booth_photos for select to authenticated
  using (true);

drop policy if exists "admin can delete booth photos" on public.booth_photos;
create policy "admin can delete booth photos"
  on public.booth_photos for delete to authenticated
  using (true);

drop policy if exists "admin can read booth videos" on public.booth_videos;
create policy "admin can read booth videos"
  on public.booth_videos for select to authenticated
  using (true);

drop policy if exists "admin can delete booth videos" on public.booth_videos;
create policy "admin can delete booth videos"
  on public.booth_videos for delete to authenticated
  using (true);


-- 4. Storage policies (bucket "booth-media") --------------------
-- Booth (anon): upload new files only — no overwrite, no delete.
drop policy if exists "booth can upload media" on storage.objects;
create policy "booth can upload media"
  on storage.objects for insert to anon
  with check (bucket_id = 'booth-media');

-- Supabase Storage's upload does an INSERT ... RETURNING, and Postgres
-- requires the new row to also pass a SELECT policy or the upload fails
-- with "new row violates row-level security policy". Same trick as the
-- disposable-camera app: anon can "see" a file only for 30 seconds after
-- it was created, which is enough for the upload to complete but useless
-- for browsing the bucket.
drop policy if exists "booth can view just-uploaded media" on storage.objects;
create policy "booth can view just-uploaded media"
  on storage.objects for select to anon
  using (bucket_id = 'booth-media' and created_at > now() - interval '30 seconds');

-- Admin: view/download + delete.
drop policy if exists "admin can read booth media" on storage.objects;
create policy "admin can read booth media"
  on storage.objects for select to authenticated
  using (bucket_id = 'booth-media');

drop policy if exists "admin can delete booth media" on storage.objects;
create policy "admin can delete booth media"
  on storage.objects for delete to authenticated
  using (bucket_id = 'booth-media');


-- 5. Booth settings (edited on settings.html) -------------------
-- One row (id = 'default') holding all booth settings as JSON:
-- language, photo strip text/theme/font, photo counts, video length,
-- printer options, etc. The booth tablet reads it (and caches it so it
-- still works offline); only the signed-in admin can change it.
create table if not exists public.booth_settings (
  id text primary key default 'default',
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.booth_settings (id) values ('default')
  on conflict (id) do nothing;

alter table public.booth_settings enable row level security;

drop policy if exists "anyone can read booth settings" on public.booth_settings;
create policy "anyone can read booth settings"
  on public.booth_settings for select to anon, authenticated
  using (true);

drop policy if exists "admin can update booth settings" on public.booth_settings;
create policy "admin can update booth settings"
  on public.booth_settings for update to authenticated
  using (true) with check (true);

drop policy if exists "admin can insert booth settings" on public.booth_settings;
create policy "admin can insert booth settings"
  on public.booth_settings for insert to authenticated
  with check (true);


-- 6. QR download of photo strips --------------------------------
-- Photo strips go into a PUBLIC bucket so a guest's phone can open
-- the QR link without logging in. Each file name contains a random
-- 36-character id, so a link can't be guessed, and anon can't list
-- the bucket. Only JPEGs up to 5 MB are accepted, so it can't be
-- abused to host other files. Videos stay in the private bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('booth-share', 'booth-share', true, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = true, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'];

-- which bucket each photo strip lives in (older rows: booth-media)
alter table public.booth_photos add column if not exists bucket text not null default 'booth-media';

drop policy if exists "booth can upload shared photos" on storage.objects;
create policy "booth can upload shared photos"
  on storage.objects for insert to anon
  with check (bucket_id = 'booth-share');

drop policy if exists "booth can view just-uploaded shared photos" on storage.objects;
create policy "booth can view just-uploaded shared photos"
  on storage.objects for select to anon
  using (bucket_id = 'booth-share' and created_at > now() - interval '30 seconds');

drop policy if exists "admin can read shared photos" on storage.objects;
create policy "admin can read shared photos"
  on storage.objects for select to authenticated
  using (bucket_id = 'booth-share');

drop policy if exists "admin can delete shared photos" on storage.objects;
create policy "admin can delete shared photos"
  on storage.objects for delete to authenticated
  using (bucket_id = 'booth-share');
