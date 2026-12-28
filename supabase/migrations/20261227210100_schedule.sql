-- Runs the roster import. Needs pg_cron and pg_net, so the local test database skips this file.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- The secret is created here and never leaves the database except in the request header.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'sync_secret');

create table private.config (key text primary key, value text not null);
alter table private.config enable row level security;
insert into private.config values ('functions_url', 'https://uwjvknxfhwaqufdjhoyc.supabase.co/functions/v1');

create function private.start_sync(p_kingdom integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := (select value from private.config where key = 'functions_url') || '/sync-rosters',
    body := jsonb_build_object('kingdom', p_kingdom),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_secret')),
    timeout_milliseconds := 5000);
end $$;

create function public.check_sync_secret(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select extensions.digest(coalesce(p_secret, ''), 'sha256') = extensions.digest(decrypted_secret, 'sha256')
  from vault.decrypted_secrets where name = 'sync_secret'
$$;

-- Manual import: at most one start every five minutes per kingdom.
create function public.request_sync(p_kingdom integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.can(p_kingdom, 'players', 'write'));
  perform pg_advisory_xact_lock(1129, p_kingdom);
  if exists (select 1 from public.sync_runs where kingdom_id = p_kingdom and started_at > now() - interval '5 minutes') then
    raise exception 'sync_recently_started' using errcode = '55000';
  end if;
  update public.roster_sources s set last_attempt_at = null from public.alliances a
    where s.kingdom_id = p_kingdom and a.kingdom_id = s.kingdom_id and a.tag = s.tag and a.is_nap and a.active;
  perform private.start_sync(p_kingdom);
end $$;

revoke execute on function private.start_sync(integer), public.check_sync_secret(text), public.request_sync(integer)
  from public, anon, authenticated;
grant execute on function public.check_sync_secret(text) to service_role;
grant execute on function public.request_sync(integer) to authenticated;

select cron.schedule('sync-rosters', '*/15 * * * *', $$
  select private.start_sync(kingdom_id) from public.kingdom_modules where module = 'players' and enabled $$);
select cron.schedule('trim-sync-runs', '20 3 * * *', $$
  delete from public.sync_runs where started_at < now() - interval '14 days' $$);
