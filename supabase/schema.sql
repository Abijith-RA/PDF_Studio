-- Privacy-first, zero-PII application telemetry table for PDF Studio.
-- Stores ONLY sanitized event codes, coarse device type, page counts, and app version.
-- NEVER stores IP addresses, PDF bytes, filenames, extracted/edited text, or images.

create table if not exists public.app_logs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  level text not null check (level in ('info', 'warn', 'error')),
  event text not null check (
    event in (
      'pdf_loaded',
      'pdf_load_error',
      'pdf_merged',
      'pdf_merge_error',
      'pdf_exported',
      'pdf_export_error',
      'pdf_extracted',
      'pdf_extract_error',
      'render_crash'
    )
  ),
  page_count integer check (page_count is null or (page_count >= 0 and page_count <= 5000)),
  error_code text check (error_code is null or error_code ~ '^[A-Za-z0-9_-]{1,48}$'),
  device_type text not null check (device_type in ('mobile', 'tablet', 'desktop')),
  app_version text not null check (app_version ~ '^[A-Za-z0-9._-]{1,24}$')
);

create index if not exists idx_app_logs_created_at_desc
  on public.app_logs (created_at desc);

create index if not exists idx_app_logs_event
  on public.app_logs (event);

-- Lock down table completely: only server-side service_role (Vercel /api/log) can write,
-- and only project owners in the Supabase Dashboard can read.
alter table public.app_logs enable row level security;

revoke all on table public.app_logs from anon, authenticated, public;

-- Optional: Run periodically or via pg_cron to retain only the latest 30 days of logs:
-- delete from public.app_logs where created_at < now() - interval '30 days';

-- User-submitted bug/feedback reports from landing page and editor toolbar.
-- Stores ONLY sanitized category, message (5-1000 chars), coarse context, device type, and version.
create table if not exists public.user_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  category text not null check (category in ('bug', 'feature', 'ui', 'other')),
  message text not null check (char_length(message) between 5 and 1000),
  page_context text not null check (page_context in ('landing', 'editor')),
  device_type text not null check (device_type in ('mobile', 'tablet', 'desktop')),
  app_version text not null check (app_version ~ '^[A-Za-z0-9._-]{1,24}$')
);

create index if not exists idx_user_reports_created_at_desc
  on public.user_reports (created_at desc);

alter table public.user_reports enable row level security;

revoke all on table public.user_reports from anon, authenticated, public;
