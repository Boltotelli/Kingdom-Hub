-- Stage 4: ministers for bear traps, Swordland, Summit League and Tri-Alliance. The confirmed plan is public.
-- Which event gets which minister follows from the calendar alone (src/lib/ministers.ts). Only the people are stored here.

create type public.minister_role as enum ('field_commander', 'marshal', 'interior');

-- Is somebody banned at some point in this time? A ban of an alliance counts for everybody who is in it now.
create function private.is_banned(p_kingdom integer, p_player bigint, p_kinds public.penalty_kind[], p_from timestamptz, p_to timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.module_enabled(p_kingdom, 'bans') and exists (
    select 1 from public.penalties b left join public.players p on p.id = p_player
    where b.kingdom_id = p_kingdom and b.kind = any (p_kinds) and b.lifted_at is null and b.starts_at < p_to and (b.ends_at is null or b.ends_at > p_from)
      and (b.player_id = p_player or b.player_id is null and b.alliance_tag = p.alliance_tag))
$$;

-- An event is found by alliance, kind, number and regular time. So the entry survives when a series is changed.
create table public.event_ministers (
  id bigint generated always as identity primary key,
  kingdom_id integer not null,
  alliance_id uuid not null,
  kind text not null check (kind in ('bear_trap', 'swordland', 'summit_league', 'tri_alliance')),
  slot smallint not null,
  occurrence timestamptz not null,
  role public.minister_role not null,
  player_id bigint not null,
  player_name text not null check (length(player_name) between 1 and 60),
  unique (kingdom_id, alliance_id, kind, slot, occurrence, role),
  foreign key (alliance_id, kingdom_id) references public.alliances (id, kingdom_id)
);
create index on public.event_ministers (alliance_id);
create index on public.event_ministers (kingdom_id, occurrence);

-- Bookings outside of the regular events. They come before every event.
create table public.minister_bookings (
  id bigint generated always as identity primary key,
  kingdom_id integer not null references public.kingdoms,
  role public.minister_role not null,
  title text not null check (length(title) between 1 and 80),
  player_id bigint not null,
  player_name text not null check (length(player_name) between 1 and 60),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at and ends_at <= starts_at + interval '7 days')
);
create index on public.minister_bookings (kingdom_id, starts_at);

-- For the forms of a module: people who may fill it in do not need the right to the player list.
create function public.find_players(p_kingdom integer, p_module text, p_query text) returns table (id bigint, name text, alliance_tag text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.alliance_tag from public.players p
  where private.can(p_kingdom, p_module, 'write') and p.kingdom_id = p_kingdom and p.left_kingdom_at is null and length(trim(p_query)) >= 2
    and (p.id::text = trim(p_query) or strpos(lower(p.name), lower(trim(p_query))) > 0)
  order by p.id::text = trim(p_query) desc, p.power desc nulls last limit 8
$$;

create function private.minister_candidate(p_kingdom integer, p_player bigint, p_from timestamptz, p_to timestamptz) returns text
language plpgsql stable security definer set search_path = '' as $$
declare p public.players;
begin
  select * into p from public.players where id = p_player and kingdom_id = p_kingdom and left_kingdom_at is null;
  if p.id is null then raise exception 'player_not_here' using errcode = 'P0002'; end if;
  if private.is_banned(p_kingdom, p_player, '{nap_exclusion,minister_ban}', p_from, p_to) then raise exception 'player_banned' using errcode = '22023'; end if;
  return left(p.name, 60);
end $$;

-- Without a player the entry is removed.
create function public.save_minister(p_kingdom integer, p_alliance uuid, p_kind text, p_slot integer, p_occurrence timestamptz, p_role public.minister_role, p_player bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_start timestamptz; v_end timestamptz;
begin
  perform private.require(private.can(p_kingdom, 'event_ministers', 'write')
    and (private.is_kingdom_admin(p_kingdom) or (private.me()).alliance_id is not distinct from p_alliance));
  select coalesce(x.new_start, p_occurrence), coalesce(x.new_start, p_occurrence) + s.duration_minutes * interval '1 minute' into v_start, v_end
  from public.event_series s left join public.event_exceptions x on x.series_id = s.id and x.occurrence = p_occurrence
  where s.kingdom_id = p_kingdom and s.alliance_id = p_alliance and s.kind = p_kind and s.slot = p_slot and private.on_grid(s, p_occurrence)
    and (x.series_id is null or x.new_start is not null) limit 1;
  if v_start is null then raise exception 'event_not_found' using errcode = 'P0002'; end if;
  if v_end <= now() then raise exception 'event_in_past' using errcode = '22023'; end if;
  if p_player is null then
    delete from public.event_ministers where kingdom_id = p_kingdom and alliance_id = p_alliance and kind = p_kind and slot = p_slot
      and occurrence = p_occurrence and role = p_role;
    return;
  end if;
  insert into public.event_ministers (kingdom_id, alliance_id, kind, slot, occurrence, role, player_id, player_name)
  values (p_kingdom, p_alliance, p_kind, p_slot, p_occurrence, p_role, p_player, private.minister_candidate(p_kingdom, p_player, v_start, v_end))
  on conflict (kingdom_id, alliance_id, kind, slot, occurrence, role) do update set player_id = excluded.player_id, player_name = excluded.player_name;
  -- There is no history of ministers. The last weeks are only kept to propose the same people again.
  delete from public.event_ministers where kingdom_id = p_kingdom and occurrence < now() - interval '60 days';
end $$;

create function public.save_minister_booking(p_kingdom integer, p_id bigint, p_data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.minister_bookings; v_name text;
begin
  perform private.require(private.can(p_kingdom, 'event_ministers', 'write') and private.is_kingdom_admin(p_kingdom));
  if p_data is null then
    delete from public.minister_bookings where id = p_id and kingdom_id = p_kingdom;
    return;
  end if;
  b := jsonb_populate_record(null::public.minister_bookings, p_data);
  if b.ends_at <= b.starts_at then raise exception 'end_before_start' using errcode = '22023'; end if;
  if b.ends_at <= now() then raise exception 'event_in_past' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(1130, p_kingdom);
  if exists (select 1 from public.minister_bookings o where o.kingdom_id = p_kingdom and o.role = b.role and o.id is distinct from p_id
    and o.starts_at < b.ends_at and o.ends_at > b.starts_at) then raise exception 'minister_booked' using errcode = '23P01'; end if;
  v_name := private.minister_candidate(p_kingdom, b.player_id, b.starts_at, b.ends_at);
  if p_id is null then
    insert into public.minister_bookings (kingdom_id, role, title, player_id, player_name, starts_at, ends_at)
    values (p_kingdom, b.role, trim(b.title), b.player_id, v_name, b.starts_at, b.ends_at);
  else
    update public.minister_bookings set role = b.role, title = trim(b.title), player_id = b.player_id, player_name = v_name, starts_at = b.starts_at, ends_at = b.ends_at
    where id = p_id and kingdom_id = p_kingdom;
  end if;
end $$;

-- A ban that comes later takes the person out of the plan at once.
create function private.remove_banned_ministers() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.event_ministers m where m.kingdom_id = new.kingdom_id and m.occurrence > now()
    and private.is_banned(m.kingdom_id, m.player_id, '{nap_exclusion,minister_ban}', m.occurrence, m.occurrence + interval '1 hour');
  delete from public.minister_bookings m where m.kingdom_id = new.kingdom_id and m.starts_at > now()
    and private.is_banned(m.kingdom_id, m.player_id, '{nap_exclusion,minister_ban}', m.starts_at, m.ends_at);
  return null;
end $$;
create trigger remove_banned_ministers after insert or update on public.penalties for each row execute function private.remove_banned_ministers();

do $$
declare t text;
begin
  foreach t in array array['event_ministers','minister_bookings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('create policy read_public on public.%I for select to anon, authenticated using (private.module_enabled(kingdom_id, ''event_ministers''))', t);
  end loop;
end $$;

revoke execute on function private.is_banned(integer, bigint, public.penalty_kind[], timestamptz, timestamptz),
  private.minister_candidate(integer, bigint, timestamptz, timestamptz), private.remove_banned_ministers(),
  public.find_players(integer, text, text), public.save_minister(integer, uuid, text, integer, timestamptz, public.minister_role, bigint),
  public.save_minister_booking(integer, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.find_players(integer, text, text), public.save_minister(integer, uuid, text, integer, timestamptz, public.minister_role, bigint),
  public.save_minister_booking(integer, bigint, jsonb) to authenticated;
