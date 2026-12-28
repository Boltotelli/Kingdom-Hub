-- Sign-ups for KvK ministers and the Flamedragon Tyrant on Discord, and the minister times in the channel of each alliance.

create table public.discord_alliances (
  alliance_id uuid primary key references public.alliances on delete cascade,
  channel_id text not null check (channel_id ~ '^[0-9]{17,20}$'),
  enabled boolean not null default true
);

-- What somebody last sent from Discord, to fill in the form again. Only that Discord account ever sees it.
create table public.discord_answers (
  user_id text not null check (user_id ~ '^[0-9]{17,20}$'),
  topic public.discord_topic not null,
  event text not null, -- The begin of the preparation, or the ID of the Tyrant.
  player_id bigint not null,
  answers jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, topic, event, player_id)
);
create index on public.discord_answers (user_id, updated_at desc);

-- The key that proves a click really comes from Discord. The bot stores it before it announces its address there.
create table public.discord_app (one boolean primary key default true check (one), verify_key text not null check (verify_key ~ '^[0-9a-f]{64}$'));

-- The channel of a message, or null if nothing is posted. The key of a result is "2027-01-25/1/BDB".
create function private.discord_target(p_kingdom integer, p_topic public.discord_topic, p_key text) returns text
language sql stable security definer set search_path = '' as $$
  select case when not private.module_enabled(p_kingdom, case p_topic when 'week' then 'calendar' when 'ministers' then 'event_ministers'
      when 'kvk_signup' then 'kvk_ministers' when 'kvk_result' then 'kvk_ministers' when 'fdt_signup' then 'fdt' else p_topic::text end) then null
    when p_topic = 'kvk_result' then (select d.channel_id from public.discord_alliances d join public.alliances a on a.id = d.alliance_id
      where a.kingdom_id = p_kingdom and a.tag = split_part(p_key, '/', 3) and a.active and d.enabled)
    else (select channel_id from public.discord_channels where kingdom_id = p_kingdom and topic = p_topic and enabled) end
$$;

create or replace function private.discord_mark(p_kingdom integer, p_topic public.discord_topic, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if private.discord_target(p_kingdom, p_topic, p_key) is null then return; end if;
  insert into public.discord_messages (kingdom_id, topic, key) values (p_kingdom, p_topic, p_key)
    on conflict (kingdom_id, topic, key) do update set dirty = true, requested_at = now();
end $$;

create or replace function private.prepare_discord(p_kingdom integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_round jsonb := public.kvk_minister_round(p_kingdom);
  v_key text := to_char((v_round ->> 'round')::timestamptz at time zone 'UTC', 'YYYY-MM-DD');
begin
  -- A worker that stopped in the middle: maybe the message is there, so nobody posts it again by itself.
  update public.discord_messages set claimed_at = null, error = 'no_answer' where kingdom_id = p_kingdom and claimed_at < now() - interval '5 minutes';
  -- The new week, on Monday 00:00 UTC. Whoever switches the topic on later in the week starts with the next one.
  if extract(isodow from now() at time zone 'UTC') = 1 and private.discord_target(p_kingdom, 'week', '') is not null then
    insert into public.discord_messages (kingdom_id, topic, key) values (p_kingdom, 'week', private.discord_key('week')) on conflict do nothing;
  end if;
  -- The ministers show the next seven days, so that message changes every day.
  update public.discord_messages set dirty = true, requested_at = now() where kingdom_id = p_kingdom and topic = 'ministers' and error is null
    and requested_at < date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' and private.discord_target(p_kingdom, 'ministers', '') is not null;
  -- A sign-up is announced once while it is open. Whenever a day closes, its message changes.
  if private.discord_target(p_kingdom, 'kvk_signup', '') is not null and now() >= (v_round ->> 'opens_at')::timestamptz then
    insert into public.discord_messages (kingdom_id, topic, key) select p_kingdom, 'kvk_signup', v_key
      where exists (select 1 from jsonb_array_elements(v_round -> 'days') d where (d ->> 'closes_at')::timestamptz > now()) on conflict do nothing;
    update public.discord_messages set dirty = true, requested_at = now() where kingdom_id = p_kingdom and topic = 'kvk_signup' and key = v_key and error is null
      and exists (select 1 from jsonb_array_elements(v_round -> 'days') d where (d ->> 'closes_at')::timestamptz between requested_at and now());
  end if;
  if private.discord_target(p_kingdom, 'fdt_signup', '') is not null then
    insert into public.discord_messages (kingdom_id, topic, key) select p_kingdom, 'fdt_signup', id::text from public.fdt_events
      where kingdom_id = p_kingdom and closes_at > now() on conflict do nothing;
    update public.discord_messages m set dirty = true, requested_at = now() from public.fdt_events e where m.kingdom_id = p_kingdom and m.topic = 'fdt_signup'
      and m.key = e.id::text and m.error is null and e.closes_at between m.requested_at and now();
  end if;
  return exists (select 1 from public.discord_messages m where m.kingdom_id = p_kingdom and m.dirty and m.claimed_at is null and private.discord_target(p_kingdom, m.topic, m.key) is not null);
end $$;

create or replace function public.claim_discord_messages(p_kingdom integer) returns table (id bigint, topic public.discord_topic, key text, target text, message_id text)
language sql security definer set search_path = '' as $$
  update public.discord_messages m set dirty = false, claimed_at = now()
  from (select x.id, private.discord_target(p_kingdom, x.topic, x.key) as channel from public.discord_messages x
    where x.kingdom_id = p_kingdom and x.dirty and x.claimed_at is null and private.discord_target(p_kingdom, x.topic, x.key) is not null
    order by x.requested_at, x.id limit 10 for update skip locked) c
  where m.id = c.id
  returning m.id, m.topic, m.key, c.channel, case when m.channel_id = c.channel then m.message_id end
$$;

create or replace function public.save_discord_channel(p_kingdom integer, p_topic public.discord_topic, p_channel text, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require((select private.is_super()) and p_topic <> 'kvk_result');
  if trim(p_channel) !~ '^[0-9]{17,20}$' then raise exception 'channel_invalid' using errcode = '22023'; end if;
  insert into public.discord_channels values (p_kingdom, p_topic, trim(p_channel), p_enabled)
    on conflict (kingdom_id, topic) do update set channel_id = excluded.channel_id, enabled = excluded.enabled;
  if not p_enabled then update public.discord_messages set dirty = false where kingdom_id = p_kingdom and topic = p_topic;
  elsif p_topic in ('laws', 'ministers') then perform private.discord_mark(p_kingdom, p_topic, private.discord_key(p_topic));
  -- A sign-up moves along to a new channel. The bot leaves out those that are closed.
  elsif p_topic in ('kvk_signup', 'fdt_signup') then
    update public.discord_messages set dirty = true, requested_at = now() where kingdom_id = p_kingdom and topic = p_topic and channel_id <> trim(p_channel); end if;
  perform private.audit(p_kingdom, 'discord_channel', p_topic::text, jsonb_build_object('channel', trim(p_channel), 'enabled', p_enabled));
end $$;

create or replace function public.send_discord(p_kingdom integer, p_topic public.discord_topic, p_key text, p_new boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_key text := coalesce(p_key, private.discord_key(p_topic));
begin
  perform private.require((select private.is_super()));
  if private.discord_target(p_kingdom, p_topic, v_key) is null then raise exception 'discord_off' using errcode = '55000'; end if;
  update public.discord_messages set message_id = case when p_new then null else message_id end, dirty = true, requested_at = now(), error = null
    where kingdom_id = p_kingdom and topic = p_topic and key = v_key;
  if not found then
    if p_topic not in ('laws', 'week', 'ministers') or p_key is not null then raise exception 'not_found' using errcode = 'P0002'; end if;
    perform private.discord_mark(p_kingdom, p_topic, v_key);
  end if;
end $$;

drop function private.discord_on(integer, public.discord_topic);

-- Minister times ----------------------------------------------------------------------

create function private.discord_result_key(p_round timestamptz, p_day smallint, p_tag text) returns text language sql stable set search_path = '' as $$
  select to_char(p_round at time zone 'UTC', 'YYYY-MM-DD') || '/' || p_day || '/' || p_tag
$$;

create function public.save_discord_alliance(p_alliance uuid, p_channel text, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.alliances; r record;
begin
  perform private.require((select private.is_super()));
  select * into a from public.alliances where id = p_alliance;
  if a.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if trim(p_channel) !~ '^[0-9]{17,20}$' then raise exception 'channel_invalid' using errcode = '22023'; end if;
  insert into public.discord_alliances values (a.id, trim(p_channel), p_enabled) on conflict (alliance_id) do update set channel_id = excluded.channel_id, enabled = excluded.enabled;
  if p_enabled then
    -- Times that are published already and not over yet.
    for r in select distinct round, day from public.kvk_minister_slots where kingdom_id = a.kingdom_id and alliance_tag = a.tag and round + day * interval '1 day' > now() loop
      perform private.discord_mark(a.kingdom_id, 'kvk_result', private.discord_result_key(r.round, r.day, a.tag));
    end loop;
  else update public.discord_messages set dirty = false where kingdom_id = a.kingdom_id and topic = 'kvk_result' and split_part(key, '/', 3) = a.tag; end if;
  perform private.audit(a.kingdom_id, 'discord_channel', a.tag, jsonb_build_object('channel', trim(p_channel), 'enabled', p_enabled));
end $$;

create function private.discord_signups_changed() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(coalesce(new, old)); v_kingdom integer := (r ->> 'kingdom_id')::integer;
begin
  if tg_table_name = 'kvk_minister_slots' then
    if r ->> 'alliance_tag' is not null and (r ->> 'round')::timestamptz + (r ->> 'day')::integer * interval '1 day' > now() then
      perform private.discord_mark(v_kingdom, 'kvk_result', private.discord_result_key((r ->> 'round')::timestamptz, (r ->> 'day')::smallint, r ->> 'alliance_tag'));
    end if;
  elsif tg_table_name = 'fdt_events' then perform private.discord_mark(v_kingdom, 'fdt_signup', r ->> 'id');
  -- Other days or closing times. Only a message that is there changes, the once-a-minute check announces new ones.
  elsif private.discord_target(v_kingdom, 'kvk_signup', '') is not null then
    update public.discord_messages set dirty = true, requested_at = now() where kingdom_id = v_kingdom and topic = 'kvk_signup'
      and key = to_char(private.kvk_round(v_kingdom) at time zone 'UTC', 'YYYY-MM-DD');
  end if;
  return null;
end $$;
create trigger discord_changed after insert or update or delete on public.kvk_minister_slots for each row execute function private.discord_signups_changed();
create trigger discord_changed after insert or update or delete on public.kvk_minister_days for each row execute function private.discord_signups_changed();
create trigger discord_changed after insert or delete or update of starts_at, closes_at on public.fdt_events for each row execute function private.discord_signups_changed();

-- For the buttons ---------------------------------------------------------------------

-- Everything the form needs in one go, because Discord waits three seconds. Without a player it is the one this Discord account used last.
create function public.discord_signup(p_topic public.discord_topic, p_kingdom integer, p_event text, p_user text, p_player bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_kingdom integer := p_kingdom; v_player bigint := p_player; e public.fdt_events;
begin
  if p_topic = 'kvk_signup' then
    v := public.kvk_minister_round(p_kingdom);
    if v is null or to_char((v ->> 'round')::timestamptz at time zone 'UTC', 'YYYY-MM-DD') <> p_event then raise exception 'signup_closed' using errcode = '22023'; end if;
  else
    select * into e from public.fdt_events where id = p_event::bigint;
    v_kingdom := e.kingdom_id;
    if e.id is null or not private.module_enabled(e.kingdom_id, 'fdt') or now() >= e.closes_at then raise exception 'signup_closed' using errcode = '22023'; end if;
    v := jsonb_build_object('starts_at', e.starts_at, 'closes_at', e.closes_at);
  end if;
  if v_player is null then
    select a.player_id into v_player from public.discord_answers a join public.players p on p.id = a.player_id and p.kingdom_id = v_kingdom and p.left_kingdom_at is null
      where a.user_id = p_user order by a.updated_at desc limit 1;
  end if;
  if v_player is null then return v; end if;
  return v || jsonb_build_object('player', public.survey_player(v_kingdom, v_player),
    'answers', coalesce((select answers from public.discord_answers where user_id = p_user and topic = p_topic and event = p_event and player_id = v_player), '{}'));
end $$;

-- Merges the answers of one part (a day, or the Tyrant) into the stored ones and returns them all. Null removes a field.
create function public.save_discord_answers(p_topic public.discord_topic, p_event text, p_user text, p_player bigint, p_part text, p_answers jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  delete from public.discord_answers where updated_at < now() - interval '180 days';
  insert into public.discord_answers (user_id, topic, event, player_id) values (p_user, p_topic, p_event, p_player) on conflict do nothing;
  update public.discord_answers set answers = answers || jsonb_build_object(p_part, jsonb_strip_nulls(coalesce(answers -> p_part, '{}') || p_answers)), updated_at = now()
    where user_id = p_user and topic = p_topic and event = p_event and player_id = p_player returning answers into v;
  return v;
end $$;

create function public.save_discord_app(p_key text) returns void language sql security definer set search_path = '' as $$
  insert into public.discord_app (verify_key) values (p_key) on conflict (one) do update set verify_key = excluded.verify_key
$$;

do $$
declare t text;
begin
  foreach t in array array['discord_alliances','discord_answers','discord_app'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant select on public.discord_alliances to authenticated;
create policy read_super on public.discord_alliances for select to authenticated using ((select private.is_super()));

revoke execute on function private.discord_target(integer, public.discord_topic, text), private.discord_result_key(timestamptz, smallint, text),
  private.discord_signups_changed(), public.save_discord_alliance(uuid, text, boolean), public.save_discord_app(text),
  public.discord_signup(public.discord_topic, integer, text, text, bigint), public.save_discord_answers(public.discord_topic, text, text, bigint, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_discord_alliance(uuid, text, boolean) to authenticated;
grant execute on function public.save_discord_app(text), public.discord_signup(public.discord_topic, integer, text, text, bigint),
  public.save_discord_answers(public.discord_topic, text, text, bigint, text, jsonb),
  public.save_kvk_signup(integer, bigint, jsonb), public.save_fdt_signup(bigint, bigint, jsonb) to service_role;
