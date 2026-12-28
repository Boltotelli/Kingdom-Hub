-- Stage 6: what the hub posts on Discord. Nothing is posted before a super admin gives a topic its channel.

create type public.discord_topic as enum ('laws', 'bans', 'week', 'ministers');

create table public.discord_channels (
  kingdom_id integer not null references public.kingdoms,
  topic public.discord_topic not null,
  channel_id text not null check (channel_id ~ '^[0-9]{17,20}$'),
  enabled boolean not null default true,
  primary key (kingdom_id, topic)
);

-- One row for each message. The key makes a second message for the same ban or week impossible.
-- A failed message is never repeated by itself. That needs a new change or a person.
create table public.discord_messages (
  id bigint generated always as identity primary key,
  kingdom_id integer not null references public.kingdoms,
  topic public.discord_topic not null,
  key text not null,
  channel_id text, -- Where the message is, not where the next one goes.
  message_id text,
  dirty boolean not null default true,
  requested_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  error text,
  unique (kingdom_id, topic, key)
);
create index on public.discord_messages (kingdom_id, requested_at desc);

-- Laws and ministers keep one message for good, the calendar gets a new one each week.
create function private.discord_key(p_topic public.discord_topic) returns text language sql stable set search_path = '' as $$
  select case when p_topic = 'week' then to_char(date_trunc('week', now() at time zone 'UTC'), 'YYYY-MM-DD') else p_topic::text end
$$;

create function private.discord_on(p_kingdom integer, p_topic public.discord_topic) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.module_enabled(p_kingdom, case p_topic when 'week' then 'calendar' when 'ministers' then 'event_ministers' else p_topic::text end)
    and exists (select 1 from public.discord_channels where kingdom_id = p_kingdom and topic = p_topic and enabled)
$$;

create function private.discord_mark(p_kingdom integer, p_topic public.discord_topic, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.discord_on(p_kingdom, p_topic) then return; end if;
  insert into public.discord_messages (kingdom_id, topic, key) values (p_kingdom, p_topic, p_key)
    on conflict (kingdom_id, topic, key) do update set dirty = true, requested_at = now();
end $$;

-- What makes a message out of date.
create function private.discord_changed() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(coalesce(new, old));
begin
  if tg_table_name = 'penalties' then perform private.discord_mark(new.kingdom_id, 'bans', new.id::text);
  elsif tg_table_name = 'law_versions' then perform private.discord_mark(new.kingdom_id, 'laws', 'laws');
  elsif tg_table_name = 'event_exceptions' then
    perform private.discord_mark((select kingdom_id from public.event_series where id = (r ->> 'series_id')::bigint), 'ministers', 'ministers');
  else perform private.discord_mark((r ->> 'kingdom_id')::integer, 'ministers', 'ministers');
  end if;
  return null;
end $$;
create trigger discord_changed after insert on public.penalties for each row execute function private.discord_changed();
create trigger discord_changed after insert or update on public.law_versions for each row execute function private.discord_changed();
create trigger discord_changed after insert or update or delete on public.event_series for each row execute function private.discord_changed();
create trigger discord_changed after insert or update or delete on public.event_exceptions for each row execute function private.discord_changed();
create trigger discord_changed after insert or update or delete on public.event_ministers for each row execute function private.discord_changed();
create trigger discord_changed after insert or update or delete on public.minister_bookings for each row execute function private.discord_changed();

-- Once a minute. True if something has to be posted.
create function private.prepare_discord(p_kingdom integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  -- A worker that stopped in the middle: maybe the message is there, so nobody posts it again by itself.
  update public.discord_messages set claimed_at = null, error = 'no_answer' where kingdom_id = p_kingdom and claimed_at < now() - interval '5 minutes';
  -- The new week, on Monday 00:00 UTC. Whoever switches the topic on later in the week starts with the next one.
  if extract(isodow from now() at time zone 'UTC') = 1 and private.discord_on(p_kingdom, 'week') then
    insert into public.discord_messages (kingdom_id, topic, key) values (p_kingdom, 'week', private.discord_key('week')) on conflict do nothing;
  end if;
  -- The ministers show the next seven days, so that message changes every day.
  update public.discord_messages set dirty = true, requested_at = now() where kingdom_id = p_kingdom and topic = 'ministers' and error is null
    and requested_at < date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' and private.discord_on(p_kingdom, 'ministers');
  return exists (select 1 from public.discord_messages m where m.kingdom_id = p_kingdom and m.dirty and m.claimed_at is null and private.discord_on(p_kingdom, m.topic));
end $$;

-- For the worker --------------------------------------------------------------------

create function public.claim_discord_messages(p_kingdom integer) returns table (id bigint, topic public.discord_topic, key text, target text, message_id text)
language sql security definer set search_path = '' as $$
  update public.discord_messages m set dirty = false, claimed_at = now()
  from public.discord_channels c
  where c.kingdom_id = m.kingdom_id and c.topic = m.topic and m.id in (
    select x.id from public.discord_messages x where x.kingdom_id = p_kingdom and x.dirty and x.claimed_at is null and private.discord_on(p_kingdom, x.topic)
    order by x.requested_at, x.id limit 10 for update skip locked)
  returning m.id, m.topic, m.key, c.channel_id, case when m.channel_id = c.channel_id then m.message_id end
$$;

-- Nothing to post, such as a ban that was lifted at once, ends without a message and without an error.
create function public.finish_discord_message(p_id bigint, p_channel text, p_message text, p_error text) returns void
language sql security definer set search_path = '' as $$
  update public.discord_messages set claimed_at = null, error = left(p_error, 300),
    channel_id = coalesce(case when p_message is not null then p_channel end, channel_id), message_id = coalesce(p_message, message_id),
    sent_at = case when p_error is null and p_message is not null then now() else sent_at end where id = p_id
$$;

-- For the page ----------------------------------------------------------------------

create function public.save_discord_channel(p_kingdom integer, p_topic public.discord_topic, p_channel text, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require((select private.is_super()));
  if trim(p_channel) !~ '^[0-9]{17,20}$' then raise exception 'channel_invalid' using errcode = '22023'; end if;
  insert into public.discord_channels values (p_kingdom, p_topic, trim(p_channel), p_enabled)
    on conflict (kingdom_id, topic) do update set channel_id = excluded.channel_id, enabled = excluded.enabled;
  if not p_enabled then update public.discord_messages set dirty = false where kingdom_id = p_kingdom and topic = p_topic;
  elsif p_topic in ('laws', 'ministers') then perform private.discord_mark(p_kingdom, p_topic, private.discord_key(p_topic)); end if;
  perform private.audit(p_kingdom, 'discord_channel', p_topic::text, jsonb_build_object('channel', trim(p_channel), 'enabled', p_enabled));
end $$;

-- p_new posts a new message, for example because somebody deleted the old one. Bans only by their existing row, so old bans are never announced.
create function public.send_discord(p_kingdom integer, p_topic public.discord_topic, p_key text, p_new boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_key text := coalesce(p_key, private.discord_key(p_topic));
begin
  perform private.require((select private.is_super()));
  if not private.discord_on(p_kingdom, p_topic) then raise exception 'discord_off' using errcode = '55000'; end if;
  update public.discord_messages set message_id = case when p_new then null else message_id end, dirty = true, requested_at = now(), error = null
    where kingdom_id = p_kingdom and topic = p_topic and key = v_key;
  if not found then
    if p_topic = 'bans' or p_key is not null then raise exception 'not_found' using errcode = 'P0002'; end if;
    perform private.discord_mark(p_kingdom, p_topic, v_key);
  end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array['discord_channels','discord_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy read_super on public.%I for select to authenticated using ((select private.is_super()))', t);
  end loop;
end $$;

revoke execute on function private.discord_key(public.discord_topic), private.discord_on(integer, public.discord_topic),
  private.discord_mark(integer, public.discord_topic, text), private.discord_changed(), private.prepare_discord(integer),
  public.claim_discord_messages(integer), public.finish_discord_message(bigint, text, text, text),
  public.save_discord_channel(integer, public.discord_topic, text, boolean), public.send_discord(integer, public.discord_topic, text, boolean)
  from public, anon, authenticated;
grant execute on function public.claim_discord_messages(integer), public.finish_discord_message(bigint, text, text, text) to service_role;
grant execute on function public.save_discord_channel(integer, public.discord_topic, text, boolean),
  public.send_discord(integer, public.discord_topic, text, boolean) to authenticated;
