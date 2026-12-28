-- Stage 5: sign-ups without an account and the plans for KvK ministers and the Flamedragon Tyrant.
-- Whoever signs up only gives a player ID. Answers are never handed out again to somebody without an account.

alter table public.players add column mystic_score integer check (mystic_score >= 0);

create function public.save_mystic_scores(p_kingdom integer, p_rows jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.players p set mystic_score = r.score from jsonb_to_recordset(p_rows) r(id bigint, score integer)
  where p.id = r.id and p.kingdom_id = p_kingdom and r.score >= 0 and p.mystic_score is distinct from r.score
$$;

-- KvK ministers ---------------------------------------------------------------------
-- Day 1 is for construction, day 2 for research, day 4 for training. Each has 48 slots of half an hour.

-- The days in the survey, and how long before its begin each one closes. A negative time closes after the begin.
-- Without any row days 1 and 4 are in, and both close twelve hours before.
create table public.kvk_minister_days (
  kingdom_id integer not null references public.kingdoms,
  day smallint not null check (day in (1, 2, 4)),
  closes_before interval not null,
  primary key (kingdom_id, day)
);

create table public.kvk_minister_signups (
  kingdom_id integer not null references public.kingdoms,
  round timestamptz not null, -- When the preparation begins.
  day smallint not null check (day in (1, 2, 4)),
  player_id bigint not null,
  player_name text not null,
  alliance_tag text,
  town_center smallint,
  amounts jsonb not null,
  slots smallint[] not null check (cardinality(slots) between 1 and 48),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (kingdom_id, round, day, player_id)
);

-- The confirmed plan. Old rounds stay as the archive.
create table public.kvk_minister_slots (
  kingdom_id integer not null references public.kingdoms,
  round timestamptz not null,
  day smallint not null check (day in (1, 2, 4)),
  slot smallint not null check (slot between 0 and 47),
  player_id bigint not null,
  player_name text not null,
  alliance_tag text,
  primary key (kingdom_id, round, day, slot),
  unique (kingdom_id, round, day, player_id)
);

-- The running KvK until its eighth day, then the next one, 28 days after the last.
create function private.kvk_round(p_kingdom integer) returns timestamptz language sql stable security definer set search_path = '' as $$
  select case when now() < s + interval '8 days' then s
    else s + ceil(extract(epoch from now() - s) / (28 * 86400)) * interval '28 days' end
  from (select coalesce((select kvk_prep_start from public.kingdom_info where kingdom_id = p_kingdom),
    (select max(starts_at) from public.kvk_seasons where kingdom_id = p_kingdom)) s) x
$$;

-- Sign-ups open a week before the preparation.
create function public.kvk_minister_round(p_kingdom integer) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('round', r, 'opens_at', r - interval '7 days', 'days',
    (select jsonb_agg(jsonb_build_object('day', d.day, 'closes_at', r + (d.day - 1) * interval '1 day' - d.closes_before) order by d.day)
     from (select day, closes_before from public.kvk_minister_days where kingdom_id = p_kingdom
       union all select v.day, interval '12 hours' from (values (1), (4)) v(day)
       where not exists (select 1 from public.kvk_minister_days where kingdom_id = p_kingdom)) d))
  from private.kvk_round(p_kingdom) r where r is not null and private.module_enabled(p_kingdom, 'kvk_ministers')
$$;

-- What the game shows about a player anyway, to check the ID and fill in the form.
create function public.survey_player(p_kingdom integer, p_player bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform private.require(private.module_enabled(p_kingdom, 'kvk_ministers') or private.module_enabled(p_kingdom, 'fdt'));
  select jsonb_build_object('id', id, 'name', name, 'alliance_tag', alliance_tag, 'town_center', town_center, 'mystic_score', mystic_score) into v
  from public.players where id = p_player and kingdom_id = p_kingdom and left_kingdom_at is null;
  if v is null then raise exception 'player_not_here' using errcode = 'P0002'; end if;
  return v;
end $$;

-- Several days at once, all or nothing. A day without slots takes the sign-up back.
create function public.save_kvk_signup(p_kingdom integer, p_player bigint, p_days jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_info jsonb := public.kvk_minister_round(p_kingdom); v_round timestamptz := (v_info ->> 'round')::timestamptz;
  v_late boolean := private.can(p_kingdom, 'kvk_ministers', 'write');
  p public.players; r record; v_slots smallint[]; v_closes timestamptz; v_start timestamptz; v_allowed text[]; v_needed text[];
begin
  perform private.require(v_round is not null);
  select * into p from public.players where id = p_player and kingdom_id = p_kingdom and left_kingdom_at is null;
  if p.id is null then raise exception 'player_not_here' using errcode = 'P0002'; end if;
  for r in select * from jsonb_to_recordset(p_days) x(day smallint, slots smallint[], amounts jsonb) loop
    select (d ->> 'closes_at')::timestamptz into v_closes from jsonb_array_elements(v_info -> 'days') d where (d ->> 'day')::smallint = r.day;
    if v_closes is null or not v_late and (now() < (v_info ->> 'opens_at')::timestamptz or now() >= v_closes) then
      raise exception 'signup_closed' using errcode = '22023';
    end if;
    select array_agg(distinct s order by s) into v_slots from unnest(r.slots) s;
    if v_slots is null then
      delete from public.kvk_minister_signups where kingdom_id = p_kingdom and round = v_round and day = r.day and player_id = p_player;
      continue;
    end if;
    if not v_slots <@ (select array_agg(s::smallint) from generate_series(0, 47) s) then raise exception 'signup_invalid' using errcode = '22023'; end if;
    v_needed := case r.day when 1 then '{truegold,tempered,speedups}' when 2 then '{speedups,dust}' else '{speedups}' end;
    v_allowed := v_needed || case when r.day = 1 then '{speed,barracks,range,stable,embassy,command_center,war_academy,infirmary}' else '{}' end::text[];
    if jsonb_typeof(r.amounts) is distinct from 'object' then raise exception 'signup_invalid' using errcode = '22023'; end if;
    if not r.amounts ?& v_needed or exists (select 1 from jsonb_each(r.amounts) a where a.key <> all (v_allowed)
      or case when jsonb_typeof(a.value) = 'number' then a.value::numeric not between 0 and 100000000 else true end) then
      raise exception 'signup_invalid' using errcode = '22023';
    end if;
    v_start := v_round + (r.day - 1) * interval '1 day';
    if private.is_banned(p_kingdom, p_player, '{nap_exclusion,minister_ban}', v_start, v_start + interval '1 day') then
      raise exception 'player_banned' using errcode = '22023';
    end if;
    insert into public.kvk_minister_signups (kingdom_id, round, day, player_id, player_name, alliance_tag, town_center, amounts, slots)
    values (p_kingdom, v_round, r.day, p_player, left(p.name, 60), p.alliance_tag, p.town_center, r.amounts, v_slots)
    on conflict (kingdom_id, round, day, player_id) do update set player_name = excluded.player_name, alliance_tag = excluded.alliance_tag,
      town_center = excluded.town_center, amounts = excluded.amounts, slots = excluded.slots, updated_at = now();
  end loop;
end $$;

-- Replaces the plan of one day: [{"slot": 0, "player": 1}, …]
create function public.save_kvk_plan(p_kingdom integer, p_day smallint, p_plan jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_round timestamptz := private.kvk_round(p_kingdom); v_start timestamptz := v_round + (p_day - 1) * interval '1 day'; r record; v_name text;
begin
  perform private.require(private.can(p_kingdom, 'kvk_ministers', 'write') and v_round is not null);
  perform pg_advisory_xact_lock(1131, p_kingdom);
  delete from public.kvk_minister_slots where kingdom_id = p_kingdom and round = v_round and day = p_day;
  for r in select * from jsonb_to_recordset(p_plan) x(slot smallint, player bigint) loop
    v_name := private.minister_candidate(p_kingdom, r.player, v_start + r.slot * interval '30 minutes', v_start + (r.slot + 1) * interval '30 minutes');
    insert into public.kvk_minister_slots (kingdom_id, round, day, slot, player_id, player_name, alliance_tag)
    values (p_kingdom, v_round, p_day, r.slot, r.player, v_name, (select alliance_tag from public.players where id = r.player));
  end loop;
  perform private.audit(p_kingdom, 'kvk_plan_saved', p_day::text, jsonb_build_object('slots', jsonb_array_length(p_plan)));
end $$;

-- [{"day": 1, "closes_at": "…"}, …] with the times of the current round. Later rounds keep the same distance to the day.
create function public.set_kvk_minister_days(p_kingdom integer, p_days jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_round timestamptz := private.kvk_round(p_kingdom);
begin
  perform private.require(private.can(p_kingdom, 'kvk_ministers', 'write') and private.is_kingdom_admin(p_kingdom) and v_round is not null);
  if jsonb_array_length(p_days) = 0 then raise exception 'days_missing' using errcode = '22023'; end if;
  delete from public.kvk_minister_days where kingdom_id = p_kingdom;
  insert into public.kvk_minister_days (kingdom_id, day, closes_before)
  select p_kingdom, day, v_round + (day - 1) * interval '1 day' - closes_at from jsonb_to_recordset(p_days) x(day smallint, closes_at timestamptz);
  if exists (select 1 from public.kvk_minister_days where kingdom_id = p_kingdom
    and (closes_before < interval '-1 day' or closes_before > day * interval '1 day' + interval '6 days')) then
    raise exception 'closing_out_of_range' using errcode = '22023';
  end if;
  perform private.audit(p_kingdom, 'kvk_days_saved', null, p_days);
end $$;

-- Flamedragon Tyrant ----------------------------------------------------------------

create table public.fdt_events (
  id bigint generated always as identity primary key,
  kingdom_id integer not null references public.kingdoms,
  starts_at timestamptz not null,
  closes_at timestamptz not null check (closes_at <= starts_at),
  -- The plan as everybody sees it, with names. Empty until somebody publishes it.
  published jsonb,
  published_at timestamptz,
  unique (kingdom_id, starts_at)
);

create table public.fdt_signups (
  event_id bigint not null references public.fdt_events on delete cascade,
  player_id bigint not null,
  player_name text not null,
  alliance_tag text,
  town_center smallint,
  mystic_score integer,
  infantry text not null, cavalry text not null, archers text not null,
  availability text not null check (availability in ('full', 'most', 'some')),
  voice boolean not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (event_id, player_id),
  check (array[infantry, cavalry, archers] <@ '{tg8_t11,tg8_t10,tg7_t11,tg7_t10,tg6_t11,tg6_t10,tg5_t10,tg4_t10,tg3_t10,tg2_t10,tg1_t10,t10}'::text[])
);

-- The draft. The revision keeps two planners from overwriting each other.
create table public.fdt_plans (
  event_id bigint primary key references public.fdt_events on delete cascade,
  plan jsonb not null check (jsonb_typeof(plan) = 'object' and length(plan::text) < 200000),
  revision integer not null default 1,
  updated_at timestamptz not null default now()
);

create function private.fdt_kingdom(p_event bigint) returns integer language sql stable security definer set search_path = '' as $$
  select kingdom_id from public.fdt_events where id = p_event
$$;

-- Without a start the event is deleted, but only as long as nobody signed up.
create function public.save_fdt_event(p_kingdom integer, p_id bigint, p_starts timestamptz, p_closes timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.can(p_kingdom, 'fdt', 'write') and private.is_kingdom_admin(p_kingdom));
  if p_starts is null then
    if exists (select 1 from public.fdt_signups where event_id = p_id) then raise exception 'event_has_signups' using errcode = '22023'; end if;
    delete from public.fdt_events where id = p_id and kingdom_id = p_kingdom;
    return;
  end if;
  if p_closes > p_starts then raise exception 'closes_after_start' using errcode = '22023'; end if;
  if p_id is null then insert into public.fdt_events (kingdom_id, starts_at, closes_at) values (p_kingdom, p_starts, p_closes);
  else update public.fdt_events set starts_at = p_starts, closes_at = p_closes where id = p_id and kingdom_id = p_kingdom; end if;
end $$;

-- Without data the sign-up is taken back.
create function public.save_fdt_signup(p_event bigint, p_player bigint, p_data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.fdt_events; p public.players; s public.fdt_signups;
begin
  select * into e from public.fdt_events where id = p_event;
  perform private.require(e.id is not null and private.module_enabled(e.kingdom_id, 'fdt'));
  if now() >= e.closes_at and not private.can(e.kingdom_id, 'fdt', 'write') then raise exception 'signup_closed' using errcode = '22023'; end if;
  if p_data is null then
    delete from public.fdt_signups where event_id = p_event and player_id = p_player;
    return;
  end if;
  select * into p from public.players where id = p_player and kingdom_id = e.kingdom_id and left_kingdom_at is null;
  if p.id is null then raise exception 'player_not_here' using errcode = 'P0002'; end if;
  if private.is_banned(e.kingdom_id, p_player, '{nap_exclusion,event_exclusion}', e.starts_at, e.starts_at + interval '1 day') then
    raise exception 'player_banned' using errcode = '22023';
  end if;
  s := jsonb_populate_record(null::public.fdt_signups, p_data);
  insert into public.fdt_signups (event_id, player_id, player_name, alliance_tag, town_center, mystic_score, infantry, cavalry, archers, availability, voice)
  values (p_event, p_player, left(p.name, 60), p.alliance_tag, p.town_center, p.mystic_score, s.infantry, s.cavalry, s.archers, s.availability, s.voice)
  on conflict (event_id, player_id) do update set player_name = excluded.player_name, alliance_tag = excluded.alliance_tag, town_center = excluded.town_center,
    mystic_score = excluded.mystic_score, infantry = excluded.infantry, cavalry = excluded.cavalry, archers = excluded.archers,
    availability = excluded.availability, voice = excluded.voice, updated_at = now();
end $$;

create function public.save_fdt_plan(p_event bigint, p_plan jsonb, p_revision integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare v integer;
begin
  perform private.require(private.can(private.fdt_kingdom(p_event), 'fdt', 'write'));
  if p_revision = 0 then insert into public.fdt_plans (event_id, plan) values (p_event, p_plan) on conflict do nothing returning revision into v;
  else update public.fdt_plans set plan = p_plan, revision = revision + 1, updated_at = now() where event_id = p_event and revision = p_revision returning revision into v; end if;
  if v is null then raise exception 'plan_changed' using errcode = '40001'; end if;
  return v;
end $$;

create function public.publish_fdt_plan(p_event bigint, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_plan jsonb; v_kingdom integer := private.fdt_kingdom(p_event);
begin
  perform private.require(private.can(v_kingdom, 'fdt', 'write'));
  if p_on then
    select plan || jsonb_build_object('players', coalesce((select jsonb_object_agg(e.key, e.value || jsonb_build_object('name', s.player_name, 'tag', s.alliance_tag, 'voice', s.voice))
      from jsonb_each(coalesce(plan -> 'players', '{}')) e join public.fdt_signups s on s.event_id = p_event and s.player_id::text = e.key), '{}'))
    into v_plan from public.fdt_plans where event_id = p_event;
    if v_plan is null then raise exception 'plan_empty' using errcode = '22023'; end if;
  end if;
  update public.fdt_events set published = v_plan, published_at = case when p_on then now() end where id = p_event;
  perform private.audit(v_kingdom, case when p_on then 'fdt_published' else 'fdt_withdrawn' end, p_event::text);
end $$;

-- A ban that comes later -------------------------------------------------------------

create function private.remove_banned_signups() returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  delete from public.kvk_minister_slots m where m.kingdom_id = new.kingdom_id and m.round + (m.day - 1) * interval '1 day' + m.slot * interval '30 minutes' > now()
    and private.is_banned(m.kingdom_id, m.player_id, '{nap_exclusion,minister_ban}', m.round + (m.day - 1) * interval '1 day' + m.slot * interval '30 minutes',
      m.round + (m.day - 1) * interval '1 day' + (m.slot + 1) * interval '30 minutes');
  delete from public.kvk_minister_signups m where m.kingdom_id = new.kingdom_id and m.round + m.day * interval '1 day' > now()
    and private.is_banned(m.kingdom_id, m.player_id, '{nap_exclusion,minister_ban}', m.round + (m.day - 1) * interval '1 day', m.round + m.day * interval '1 day');
  for r in delete from public.fdt_signups s using public.fdt_events e where e.id = s.event_id and e.kingdom_id = new.kingdom_id and e.starts_at > now()
    and private.is_banned(e.kingdom_id, s.player_id, '{nap_exclusion,event_exclusion}', e.starts_at, e.starts_at + interval '1 day') returning s.event_id, s.player_id loop
    update public.fdt_events set published = published #- array['players', r.player_id::text] where id = r.event_id and published is not null;
  end loop;
  return null;
end $$;
create trigger remove_banned_signups after insert or update on public.penalties for each row execute function private.remove_banned_signups();

-- Rights -----------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['kvk_minister_days','kvk_minister_signups','kvk_minister_slots','fdt_events','fdt_signups','fdt_plans'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant select on public.kvk_minister_slots, public.fdt_events to anon, authenticated;
grant select on public.kvk_minister_signups, public.fdt_signups, public.fdt_plans to authenticated;
create policy read_public on public.kvk_minister_slots for select to anon, authenticated using (private.module_enabled(kingdom_id, 'kvk_ministers'));
create policy read_public on public.fdt_events for select to anon, authenticated using (private.module_enabled(kingdom_id, 'fdt'));
create policy read_module on public.kvk_minister_signups for select to authenticated using (private.can(kingdom_id, 'kvk_ministers', 'read'));
create policy read_module on public.fdt_signups for select to authenticated using (private.can(private.fdt_kingdom(event_id), 'fdt', 'read'));
create policy read_module on public.fdt_plans for select to authenticated using (private.can(private.fdt_kingdom(event_id), 'fdt', 'read'));

revoke execute on function public.save_mystic_scores(integer, jsonb), private.kvk_round(integer), public.kvk_minister_round(integer), public.survey_player(integer, bigint),
  public.save_kvk_signup(integer, bigint, jsonb), public.save_kvk_plan(integer, smallint, jsonb), public.set_kvk_minister_days(integer, jsonb), private.fdt_kingdom(bigint),
  public.save_fdt_event(integer, bigint, timestamptz, timestamptz), public.save_fdt_signup(bigint, bigint, jsonb), public.save_fdt_plan(bigint, jsonb, integer),
  public.publish_fdt_plan(bigint, boolean), private.remove_banned_signups() from public, anon, authenticated;
grant execute on function public.save_mystic_scores(integer, jsonb) to service_role;
grant execute on function private.fdt_kingdom(bigint) to authenticated;
grant execute on function public.kvk_minister_round(integer), public.survey_player(integer, bigint), public.save_kvk_signup(integer, bigint, jsonb),
  public.save_fdt_signup(bigint, bigint, jsonb) to anon, authenticated;
grant execute on function public.save_kvk_plan(integer, smallint, jsonb), public.set_kvk_minister_days(integer, jsonb),
  public.save_fdt_event(integer, bigint, timestamptz, timestamptz), public.save_fdt_plan(bigint, jsonb, integer), public.publish_fdt_plan(bigint, boolean) to authenticated;
