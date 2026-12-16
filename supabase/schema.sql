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

-- Ephemeral durable rate-limit bucket table (stores ONLY daily-rotated one-way HMAC hashes, never raw IPs)
create table if not exists public.rate_limits (
  bucket_key text primary key,
  window_start timestamptz not null default now(),
  hit_count integer not null default 1
);

alter table public.rate_limits enable row level security;

revoke all on table public.rate_limits from anon, authenticated, public;

-- Durable rate-limited, retention-pruned, row-capped log insertion
create or replace function public.guarded_insert_app_log(
  p_bucket_key text,
  p_level text,
  p_event text,
  p_page_count integer,
  p_error_code text,
  p_device_type text,
  p_app_version text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_window timestamptz;
  v_total_rows integer;
begin
  -- Clean stale rate buckets older than 1 day
  delete from public.rate_limits where window_start < now() - interval '1 day';

  -- Durable 60-second sliding/fixed window per daily IP HMAC (max 30/min)
  select hit_count, window_start
    into v_count, v_window
    from public.rate_limits
   where bucket_key = p_bucket_key
     for update;

  if not found or v_window < now() - interval '60 seconds' then
    insert into public.rate_limits (bucket_key, window_start, hit_count)
    values (p_bucket_key, now(), 1)
    on conflict (bucket_key) do update
      set window_start = now(), hit_count = 1;
  elsif v_count >= 30 then
    return 'rate_limited';
  else
    update public.rate_limits
       set hit_count = hit_count + 1
     where bucket_key = p_bucket_key;
  end if;

  -- Enforce 30-day retention automatically and cap app_logs at 50,000 rows
  delete from public.app_logs where created_at < now() - interval '30 days';

  select count(*) into v_total_rows from public.app_logs;
  if v_total_rows >= 50000 then
    delete from public.app_logs
     where id in (
       select id from public.app_logs
       order by created_at asc
       limit (v_total_rows - 49900)
     );
  end if;

  insert into public.app_logs (
    level, event, page_count, error_code, device_type, app_version
  ) values (
    p_level, p_event, p_page_count, p_error_code, p_device_type, p_app_version
  );

  return 'ok';
end;
$$;

revoke all on function public.guarded_insert_app_log(text, text, text, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.guarded_insert_app_log(text, text, text, integer, text, text, text) to service_role;

-- Durable rate-limited, row-capped user report insertion
create or replace function public.guarded_insert_user_report(
  p_bucket_key text,
  p_category text,
  p_message text,
  p_page_context text,
  p_device_type text,
  p_app_version text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_window timestamptz;
  v_total_rows integer;
begin
  select hit_count, window_start
    into v_count, v_window
    from public.rate_limits
   where bucket_key = p_bucket_key
     for update;

  if not found or v_window < now() - interval '5 minutes' then
    insert into public.rate_limits (bucket_key, window_start, hit_count)
    values (p_bucket_key, now(), 1)
    on conflict (bucket_key) do update
      set window_start = now(), hit_count = 1;
  elsif v_count >= 5 then
    return 'rate_limited';
  else
    update public.rate_limits
       set hit_count = hit_count + 1
     where bucket_key = p_bucket_key;
  end if;

  -- Enforce hard cap on user_reports (max 2,000 rows) to prevent unbounded storage abuse
  select count(*) into v_total_rows from public.user_reports;
  if v_total_rows >= 2000 then
    return 'cap_reached';
  end if;

  insert into public.user_reports (
    category, message, page_context, device_type, app_version
  ) values (
    p_category, p_message, p_page_context, p_device_type, p_app_version
  );

  return 'ok';
end;
$$;

revoke all on function public.guarded_insert_user_report(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.guarded_insert_user_report(text, text, text, text, text, text) to service_role;
