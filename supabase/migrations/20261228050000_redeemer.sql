-- Stage 5: gift codes for the players of the kingdom. Nothing here is public. Searching and sending both start switched off.

create type public.redeem_status as enum ('queued', 'processing', 'retry', 'sent', 'already_redeemed', 'not_eligible', 'failed');

create table public.redeemer_settings (
  kingdom_id integer primary key references public.kingdoms,
  discover boolean not null default false,
  sending boolean not null default false,
  last_check_at timestamptz,
  check_error text,
  next_request_at timestamptz not null default now(),
  send_error text
);
insert into public.redeemer_settings (kingdom_id) select id from public.kingdoms;

-- A dead code keeps its name for a while. Otherwise the next search would add it again.
create table public.gift_codes (
  kingdom_id integer not null references public.kingdoms,
  code text not null check (code ~ '^[A-Za-z0-9_-]{2,80}$'),
  source text not null check (source in ('found', 'manual')),
  state text not null default 'active' check (state in ('active', 'expired', 'used_up', 'invalid', 'stopped')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  ended_at timestamptz check ((ended_at is null) = (state = 'active')),
  primary key (kingdom_id, code)
);

-- The key makes a second job for the same player and code impossible.
create table public.redeem_jobs (
  kingdom_id integer not null,
  code text not null,
  player_id bigint not null references public.players on delete cascade,
  status public.redeem_status not null default 'queued',
  attempts smallint not null default 0,
  result_code integer,
  message text check (length(message) <= 200),
  next_attempt_at timestamptz not null default now(),
  claim_token uuid,
  updated_at timestamptz not null default now(),
  primary key (kingdom_id, code, player_id),
  foreign key (kingdom_id, code) references public.gift_codes on delete cascade
);
create index on public.redeem_jobs (kingdom_id, next_attempt_at) where status in ('queued', 'retry', 'processing');
create index on public.redeem_jobs (player_id);

-- Entered by hand. The import never touches this table.
create table public.redeemer_opt_outs (
  player_id bigint primary key references public.players on delete cascade,
  kingdom_id integer not null references public.kingdoms,
  created_by uuid references public.accounts,
  created_at timestamptz not null default now()
);
create index on public.redeemer_opt_outs (kingdom_id);
create index on public.redeemer_opt_outs (created_by);

-- Computed at every use, so transfers, bans and their ends count at once. A roster older than 24 hours holds sending back.
-- Active is the same as in the player list: a sign within 30 days, and without any data nobody counts as inactive.
create function private.redeem_recipients(p_kingdom integer) returns setof bigint
language sql stable security definer set search_path = '' as $$
  select p.id from public.players p
  where p.kingdom_id = p_kingdom and p.left_kingdom_at is null and p.observed_at > now() - interval '24 hours'
    and coalesce(greatest(p.last_active_at, p.power_changed_at) > now() - interval '30 days', true)
    and not exists (select 1 from public.redeemer_opt_outs o where o.player_id = p.id)
    and not exists (select 1 from public.penalties b
      where b.kingdom_id = p_kingdom and b.kind = 'nap_exclusion' and b.lifted_at is null and b.starts_at <= now() and (b.ends_at is null or b.ends_at > now())
        and (b.player_id = p.id or b.player_id is null and b.alliance_tag = p.alliance_tag))
$$;

create function private.end_code(p_kingdom integer, p_code text, p_state text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.gift_codes set state = p_state, ended_at = now() where kingdom_id = p_kingdom and code = p_code and state = 'active';
  delete from public.redeem_jobs where kingdom_id = p_kingdom and code = p_code and status in ('queued', 'retry', 'processing');
end $$;

-- Once a minute: ends expired codes, adds missing jobs, and says what the worker has to do.
create function private.prepare_redeemer(p_kingdom integer) returns text[]
language plpgsql security definer set search_path = '' as $$
declare s public.redeemer_settings; v_work text[] := '{}';
begin
  if not private.module_enabled(p_kingdom, 'redeemer') then return v_work; end if;
  select * into s from public.redeemer_settings where kingdom_id = p_kingdom for update;
  perform private.end_code(kingdom_id, code, 'expired') from public.gift_codes
    where kingdom_id = p_kingdom and state = 'active' and expires_at <= now();
  -- Results go two days after their code ended, the name of the code after 60 days.
  delete from public.redeem_jobs j using public.gift_codes c
    where j.kingdom_id = p_kingdom and c.kingdom_id = j.kingdom_id and c.code = j.code and c.ended_at < now() - interval '2 days';
  delete from public.gift_codes where kingdom_id = p_kingdom and ended_at < now() - interval '60 days';
  if s.discover and coalesce(s.last_check_at < now() - interval '15 minutes', true) then
    update public.redeemer_settings set last_check_at = now() where kingdom_id = p_kingdom;
    v_work := array['discover'];
  end if;
  if s.sending then
    insert into public.redeem_jobs (kingdom_id, code, player_id)
      select p_kingdom, c.code, r from public.gift_codes c, private.redeem_recipients(p_kingdom) r
      where c.kingdom_id = p_kingdom and c.state = 'active' on conflict do nothing;
    if s.next_request_at <= now() and exists (select 1 from public.redeem_jobs where kingdom_id = p_kingdom
      and (status in ('queued', 'retry') and next_attempt_at <= now() or status = 'processing' and updated_at < now() - interval '90 seconds')) then
      v_work := v_work || array['send'];
    end if;
  end if;
  return v_work;
end $$;

-- For the worker --------------------------------------------------------------------

create function public.save_found_codes(p_kingdom integer, p_rows jsonb, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.gift_codes (kingdom_id, code, source, expires_at)
    select p_kingdom, r.code, 'found', r.expires_at from jsonb_to_recordset(coalesce(p_rows, '[]')) r(code text, expires_at timestamptz)
    on conflict (kingdom_id, code) do update set expires_at = coalesce(excluded.expires_at, public.gift_codes.expires_at) where public.gift_codes.state = 'active';
  update public.redeemer_settings set check_error = left(p_error, 200) where kingdom_id = p_kingdom;
end $$;

-- The next due job, or nothing. The lock on the settings keeps two workers from sending at the same time.
create function public.claim_redeem_job(p_kingdom integer) returns table (code text, player_id bigint, token uuid)
language plpgsql security definer set search_path = '' as $$
declare s public.redeemer_settings; j public.redeem_jobs; v_token uuid := gen_random_uuid();
begin
  select * into s from public.redeemer_settings x where x.kingdom_id = p_kingdom for update;
  if not private.module_enabled(p_kingdom, 'redeemer') or not s.sending or s.next_request_at > now() then return; end if;
  -- A worker that stopped in the middle: nobody knows if the request arrived, and asking again is harmless.
  update public.redeem_jobs x set status = 'retry', claim_token = null, next_attempt_at = now()
    where x.kingdom_id = p_kingdom and x.status = 'processing' and x.updated_at < now() - interval '90 seconds';
  update public.redeem_jobs x set status = 'failed', updated_at = now() where x.kingdom_id = p_kingdom and x.status = 'retry' and x.attempts >= 5;
  select x.* into j from public.redeem_jobs x
    join public.gift_codes c on c.kingdom_id = x.kingdom_id and c.code = x.code and c.state = 'active' and (c.expires_at is null or c.expires_at > now())
    join private.redeem_recipients(p_kingdom) r on r = x.player_id
    where x.kingdom_id = p_kingdom and x.status in ('queued', 'retry') and x.next_attempt_at <= now()
    order by x.next_attempt_at, c.created_at, x.player_id limit 1 for update of x skip locked;
  if j.code is null then return; end if;
  update public.redeem_jobs x set status = 'processing', attempts = x.attempts + 1, claim_token = v_token, updated_at = now()
    where x.kingdom_id = p_kingdom and x.code = j.code and x.player_id = j.player_id;
  update public.redeemer_settings x set next_request_at = now() + interval '2 seconds' where x.kingdom_id = p_kingdom;
  return query select j.code, j.player_id, v_token;
end $$;

-- p_outcome is a final status, 'retry', or the state of a code that is dead for everybody. An answer nobody knows stops sending for a while.
create function public.finish_redeem_job(p_token uuid, p_outcome text, p_result integer, p_message text, p_wait integer) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.redeem_jobs;
begin
  select * into j from public.redeem_jobs where claim_token = p_token and status = 'processing' for update;
  if j.code is null then return; end if;
  if p_outcome in ('expired', 'used_up', 'invalid') then
    perform private.end_code(j.kingdom_id, j.code, p_outcome);
    return;
  end if;
  update public.redeem_jobs set claim_token = null, result_code = p_result, message = left(p_message, 200), updated_at = now(),
    status = (case when p_outcome = 'retry' and j.attempts >= 5 then 'failed' else p_outcome end)::public.redeem_status,
    next_attempt_at = now() + coalesce(p_wait, 0) * interval '1 second' * j.attempts
    where kingdom_id = j.kingdom_id and code = j.code and player_id = j.player_id;
  update public.redeemer_settings set send_error = case when p_outcome = 'retry' then left(coalesce(p_message, 'No answer'), 200) end,
    next_request_at = greatest(next_request_at, now() + coalesce(p_wait, 0) * interval '1 second') where kingdom_id = j.kingdom_id;
end $$;

-- For the page ----------------------------------------------------------------------

create function public.save_redeemer(p_kingdom integer, p_discover boolean, p_sending boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.can(p_kingdom, 'redeemer', 'write') and private.is_kingdom_admin(p_kingdom));
  update public.redeemer_settings set discover = p_discover, sending = p_sending, send_error = case when p_sending then send_error end where kingdom_id = p_kingdom;
  perform private.audit(p_kingdom, 'redeemer_changed', null, jsonb_build_object('discover', p_discover, 'sending', p_sending));
end $$;

create function public.add_gift_code(p_kingdom integer, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.can(p_kingdom, 'redeemer', 'write') and private.is_kingdom_admin(p_kingdom));
  if trim(p_code) !~ '^[A-Za-z0-9_-]{2,80}$' then raise exception 'code_invalid' using errcode = '22023'; end if;
  insert into public.gift_codes (kingdom_id, code, source) values (p_kingdom, trim(p_code), 'manual')
    on conflict (kingdom_id, code) do update set state = 'active', ended_at = null, expires_at = null where public.gift_codes.state <> 'active';
end $$;

create function public.stop_gift_code(p_kingdom integer, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.can(p_kingdom, 'redeemer', 'write') and private.is_kingdom_admin(p_kingdom));
  perform private.end_code(p_kingdom, p_code, 'stopped');
end $$;

create function public.set_redeemer_opt_out(p_kingdom integer, p_player bigint, p_out boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tag text;
begin
  select alliance_tag into v_tag from public.players where id = p_player and kingdom_id = p_kingdom;
  if not found then raise exception 'player_not_here' using errcode = 'P0002'; end if;
  perform private.require(private.can(p_kingdom, 'redeemer', 'write') and (private.is_kingdom_admin(p_kingdom)
    or exists (select 1 from public.alliances a where a.id = (private.me()).alliance_id and a.kingdom_id = p_kingdom and a.tag = v_tag)));
  if p_out then
    insert into public.redeemer_opt_outs (player_id, kingdom_id, created_by) values (p_player, p_kingdom, (private.me()).id) on conflict do nothing;
    delete from public.redeem_jobs where player_id = p_player and status in ('queued', 'retry');
  else
    delete from public.redeemer_opt_outs where player_id = p_player;
  end if;
  perform private.audit(p_kingdom, case when p_out then 'redeemer_opt_out' else 'redeemer_opt_in' end, p_player::text, '{}');
end $$;

create function public.redeemer_overview(p_kingdom integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require(private.can(p_kingdom, 'redeemer', 'read'));
  return jsonb_build_object(
    'recipients', (select count(*) from private.redeem_recipients(p_kingdom)),
    'players', (select count(*) from public.players where kingdom_id = p_kingdom and left_kingdom_at is null),
    'totals', (select coalesce(jsonb_agg(t), '[]') from (
      select code, status, count(*) from public.redeem_jobs where kingdom_id = p_kingdom group by code, status) t),
    'opt_outs', (select coalesce(jsonb_agg(o order by o.name), '[]') from (
      select p.id, p.name, p.alliance_tag from public.redeemer_opt_outs x join public.players p on p.id = x.player_id where x.kingdom_id = p_kingdom) o),
    'problems', (select coalesce(jsonb_agg(f), '[]') from (
      select j.code, j.status, j.result_code, j.message, p.id, p.name, p.alliance_tag from public.redeem_jobs j join public.players p on p.id = j.player_id
      where j.kingdom_id = p_kingdom and j.status in ('failed', 'not_eligible') order by j.updated_at desc limit 200) f));
end $$;

do $$
declare t text;
begin
  foreach t in array array['redeemer_settings','gift_codes','redeem_jobs','redeemer_opt_outs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy read_module on public.%I for select to authenticated using (private.can(kingdom_id, ''redeemer'', ''read''))', t);
  end loop;
end $$;

revoke execute on function private.redeem_recipients(integer), private.end_code(integer, text, text), private.prepare_redeemer(integer),
  public.save_found_codes(integer, jsonb, text), public.claim_redeem_job(integer), public.finish_redeem_job(uuid, text, integer, text, integer),
  public.save_redeemer(integer, boolean, boolean), public.add_gift_code(integer, text), public.stop_gift_code(integer, text),
  public.set_redeemer_opt_out(integer, bigint, boolean), public.redeemer_overview(integer) from public, anon, authenticated;
grant execute on function public.save_found_codes(integer, jsonb, text), public.claim_redeem_job(integer),
  public.finish_redeem_job(uuid, text, integer, text, integer) to service_role;
grant execute on function public.save_redeemer(integer, boolean, boolean), public.add_gift_code(integer, text), public.stop_gift_code(integer, text),
  public.set_redeemer_opt_out(integer, bigint, boolean), public.redeemer_overview(integer) to authenticated;
