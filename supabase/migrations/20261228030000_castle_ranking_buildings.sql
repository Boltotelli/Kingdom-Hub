-- Stage 3: castle rotation, KvK ranking, sanctuaries and fortresses. All three are public while their module is on.

-- Castle ------------------------------------------------------------------------

create type public.reign_kind as enum ('king', 'supreme_king', 'transfer_manager');
create type public.reign_status as enum ('proposed', 'confirmed', 'dismissed');

-- A reign lasts until the next one begins, whatever its kind. That way two can never overlap.
create table public.reigns (
  id bigint generated always as identity primary key,
  kingdom_id integer not null references public.kingdoms,
  kind public.reign_kind not null,
  alliance_tag text, -- Empty while nobody or another kingdom rules.
  holder_name text check (length(holder_name) <= 60),
  starts_at timestamptz not null,
  status public.reign_status not null,
  imported_at timestamptz, -- The start as the source reported it. Finds the row again after a correction.
  decided_by uuid references public.accounts,
  unique (kingdom_id, imported_at)
);
create index on public.reigns (kingdom_id, starts_at desc);
create index on public.reigns (decided_by);

-- Who takes part in the rotation, and since when. Fairness only counts from here on.
create table public.castle_members (
  id bigint generated always as identity primary key,
  kingdom_id integer not null,
  alliance_id uuid not null,
  joined_at timestamptz not null,
  left_at timestamptz check (left_at > joined_at),
  foreign key (alliance_id, kingdom_id) references public.alliances (id, kingdom_id)
);
create unique index on public.castle_members (alliance_id) where left_at is null;
create index on public.castle_members (kingdom_id);

-- A decision of the NAP that replaces the proposal for one castle battle, for example after a swap.
create table public.castle_plans (
  kingdom_id integer not null,
  battle_at timestamptz not null,
  alliance_id uuid not null,
  note text check (length(note) <= 300),
  primary key (kingdom_id, battle_at),
  foreign key (alliance_id, kingdom_id) references public.alliances (id, kingdom_id)
);
create index on public.castle_plans (alliance_id);

insert into public.castle_members (kingdom_id, alliance_id, joined_at)
select kingdom_id, id, '2027-01-16 12:00Z' from public.alliances where kingdom_id = 1129 and is_nap and active;

-- History from before the rotation is only shown. Everything later waits for a person.
create function public.save_reigns(p_kingdom integer, p_rows jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.reigns (kingdom_id, kind, alliance_tag, holder_name, starts_at, status, imported_at)
  select p_kingdom, r.kind, r.alliance_tag, r.holder_name, r.starts_at, case when r.starts_at <
    (select min(joined_at) from public.castle_members where kingdom_id = p_kingdom) then 'confirmed' else 'proposed' end::public.reign_status, r.starts_at
  from jsonb_to_recordset(p_rows) r(kind public.reign_kind, alliance_tag text, holder_name text, starts_at timestamptz)
  on conflict (kingdom_id, imported_at) do nothing
$$;

create function public.save_reign(p_kingdom integer, p_id bigint, p_data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_start timestamptz := (p_data ->> 'starts_at')::timestamptz; v_tag text := nullif(trim(p_data ->> 'alliance_tag'), '');
begin
  perform private.require(private.can(p_kingdom, 'castle', 'write'));
  if v_start > now() then raise exception 'reign_in_future' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.reigns (kingdom_id, kind, alliance_tag, holder_name, starts_at, status, decided_by)
    values (p_kingdom, (p_data ->> 'kind')::public.reign_kind, v_tag, nullif(trim(p_data ->> 'holder_name'), ''), v_start, 'confirmed', (private.me()).id);
  else
    update public.reigns set kind = (p_data ->> 'kind')::public.reign_kind, alliance_tag = v_tag,
      holder_name = nullif(trim(p_data ->> 'holder_name'), ''), starts_at = v_start, status = 'confirmed', decided_by = (private.me()).id
    where id = p_id and kingdom_id = p_kingdom;
    if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  end if;
  perform private.audit(p_kingdom, 'reign_confirmed', coalesce(v_tag, '-'), p_data);
end $$;

-- Dismissed rows stay, so the import does not bring them back.
create function public.dismiss_reign(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.reigns;
begin
  select * into t from public.reigns where id = p_id for update;
  perform private.require(private.can(t.kingdom_id, 'castle', 'write'));
  update public.reigns set status = 'dismissed', decided_by = (private.me()).id where id = p_id;
  perform private.audit(t.kingdom_id, 'reign_dismissed', coalesce(t.alliance_tag, '-'), jsonb_build_object('starts_at', t.starts_at));
end $$;

create function public.set_castle_member(p_alliance uuid, p_member boolean, p_from timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.alliances;
begin
  perform private.require((select private.is_super()));
  select * into strict a from public.alliances where id = p_alliance;
  perform private.require(private.can(a.kingdom_id, 'castle', 'write'));
  if p_member then
    insert into public.castle_members (kingdom_id, alliance_id, joined_at) values (a.kingdom_id, a.id, p_from)
    on conflict (alliance_id) where left_at is null do update set joined_at = excluded.joined_at;
  else
    -- Leaving before the start means the alliance never took part.
    delete from public.castle_members where alliance_id = p_alliance and left_at is null and joined_at >= p_from;
    update public.castle_members set left_at = p_from where alliance_id = p_alliance and left_at is null;
  end if;
  perform private.audit(a.kingdom_id, 'castle_member', a.tag, jsonb_build_object('member', p_member, 'from', p_from));
end $$;

create function public.save_castle_plan(p_kingdom integer, p_battle timestamptz, p_alliance uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.can(p_kingdom, 'castle', 'write'));
  if p_battle < now() - interval '1 day' then raise exception 'event_in_past' using errcode = '22023'; end if;
  if p_alliance is null then
    delete from public.castle_plans where kingdom_id = p_kingdom and battle_at = p_battle;
  else
    insert into public.castle_plans values (p_kingdom, p_battle, p_alliance, nullif(trim(p_note), ''))
    on conflict (kingdom_id, battle_at) do update set alliance_id = excluded.alliance_id, note = excluded.note;
  end if;
  perform private.audit(p_kingdom, 'castle_plan', p_battle::text, jsonb_build_object('alliance', p_alliance, 'note', p_note));
end $$;

-- KvK ranking -------------------------------------------------------------------

create table public.kvk_seasons (
  kingdom_id integer not null references public.kingdoms,
  starts_at timestamptz not null,
  opponent integer,
  updated_at timestamptz, -- Of the points at the source. Empty before the first points.
  primary key (kingdom_id, starts_at)
);

-- Power and members are kept as they were when the preparation began.
create table public.kvk_results (
  kingdom_id integer not null,
  starts_at timestamptz not null,
  tag text not null,
  name text,
  base_power bigint check (base_power >= 0),
  base_members integer check (base_members >= 0),
  points bigint check (points >= 0),
  days bigint[] not null default '{}' check (cardinality(days) <= 5),
  primary key (kingdom_id, starts_at, tag),
  foreign key (kingdom_id, starts_at) references public.kvk_seasons on delete cascade
);

-- Runs with every hourly import. Only the first run after the start of the preparation takes the snapshot.
create function public.start_kvk_season(p_kingdom integer) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.kingdom_info;
begin
  select * into i from public.kingdom_info where kingdom_id = p_kingdom;
  if i.kvk_prep_start is null or now() not between i.kvk_prep_start and i.kvk_prep_start + interval '5 days' then return; end if;
  insert into public.kvk_seasons (kingdom_id, starts_at, opponent) values (p_kingdom, i.kvk_prep_start, i.kvk_opponent) on conflict do nothing;
  if found and now() < i.kvk_prep_start + interval '1 day' then
    insert into public.kvk_results (kingdom_id, starts_at, tag, name, base_power, base_members)
    select p_kingdom, i.kvk_prep_start, s.tag, s.name, s.power, s.member_count from public.roster_sources s where s.kingdom_id = p_kingdom;
  end if;
end $$;

create function public.save_kvk_points(p_kingdom integer, p_season jsonb, p_rows jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_start timestamptz := (p_season ->> 'starts_at')::timestamptz;
begin
  insert into public.kvk_seasons values (p_kingdom, v_start, (p_season ->> 'opponent')::integer, (p_season ->> 'updated_at')::timestamptz)
  on conflict (kingdom_id, starts_at) do update set opponent = excluded.opponent, updated_at = excluded.updated_at;
  insert into public.kvk_results as k (kingdom_id, starts_at, tag, name, points, days)
  select p_kingdom, v_start, r.tag, r.name, r.points, array(select (d.value #>> '{}')::bigint from jsonb_array_elements(r.days) with ordinality d order by d.ordinality)
  from jsonb_to_recordset(p_rows) r(tag text, name text, points bigint, days jsonb)
  on conflict (kingdom_id, starts_at, tag) do update set points = excluded.points, days = excluded.days, name = coalesce(k.name, excluded.name);
end $$;

-- Corrections of the base values, for example if the source was late.
create function public.save_kvk_base(p_kingdom integer, p_starts_at timestamptz, p_tag text, p_power bigint, p_members integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.can(p_kingdom, 'kvk_ranking', 'write'));
  update public.kvk_results set base_power = p_power, base_members = p_members where kingdom_id = p_kingdom and starts_at = p_starts_at and tag = p_tag;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.audit(p_kingdom, 'kvk_base', p_tag, jsonb_build_object('season', p_starts_at, 'power', p_power, 'members', p_members));
end $$;

-- Sanctuaries and fortresses ------------------------------------------------------

create type public.building_kind as enum ('sanctuary', 'fortress');

-- Open buildings are not given to one alliance. Several alliances may fight for them, like fortress 2.
create table public.buildings (
  id bigint generated always as identity primary key,
  kingdom_id integer not null references public.kingdoms,
  kind public.building_kind not null,
  number smallint not null check (number between 1 and 99),
  open boolean not null default false,
  active boolean not null default true,
  unique (kingdom_id, kind, number)
);

create table public.allocations (
  id bigint generated always as identity primary key,
  building_id bigint not null references public.buildings,
  alliance_id uuid not null references public.alliances,
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  decided_by uuid references public.accounts
);
create unique index on public.allocations (building_id, alliance_id) where valid_to is null;
create index on public.allocations (alliance_id);
create index on public.allocations (decided_by);

create function public.save_building(p_kingdom integer, p_id bigint, p_data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.can(p_kingdom, 'buildings', 'write'));
  if p_id is null then
    insert into public.buildings (kingdom_id, kind, number, open)
    values (p_kingdom, (p_data ->> 'kind')::public.building_kind, (p_data ->> 'number')::smallint, (p_data ->> 'open')::boolean);
  else
    update public.buildings set kind = (p_data ->> 'kind')::public.building_kind, number = (p_data ->> 'number')::smallint,
      open = (p_data ->> 'open')::boolean, active = (p_data ->> 'active')::boolean where id = p_id and kingdom_id = p_kingdom;
    if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  end if;
  perform private.audit(p_kingdom, 'building_saved', p_data ->> 'kind' || ' ' || (p_data ->> 'number'), p_data);
exception when unique_violation then raise exception 'building_exists' using errcode = '23505';
end $$;

-- One decision for all buildings at once. What does not change keeps its start date.
create function public.assign_buildings(p_kingdom integer, p_rows jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  perform private.require(private.can(p_kingdom, 'buildings', 'write'));
  for r in select b.id, b.open, coalesce(array(select jsonb_array_elements_text(x.alliances)::uuid), '{}') alliances
    from jsonb_to_recordset(p_rows) x(building_id bigint, alliances jsonb) join public.buildings b on b.id = x.building_id and b.kingdom_id = p_kingdom for update of b
  loop
    if not r.open and cardinality(r.alliances) > 1 then raise exception 'one_alliance_only' using errcode = '22023'; end if;
    if exists (select 1 from unnest(r.alliances) a where not exists (select 1 from public.alliances where id = a and kingdom_id = p_kingdom and active)) then
      raise exception 'alliance_unknown' using errcode = '22023';
    end if;
    update public.allocations set valid_to = now() where building_id = r.id and valid_to is null and alliance_id <> all (r.alliances);
    insert into public.allocations (building_id, alliance_id, decided_by) select r.id, a, (private.me()).id from unnest(r.alliances) a
    on conflict (building_id, alliance_id) where valid_to is null do nothing;
  end loop;
  perform private.audit(p_kingdom, 'buildings_assigned', null, p_rows);
end $$;

-- Rights --------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['reigns','castle_members','castle_plans','kvk_seasons','kvk_results','buildings','allocations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to anon, authenticated', t);
  end loop;
end $$;
create policy read_public on public.reigns for select to anon, authenticated using (status <> 'dismissed' and private.module_enabled(kingdom_id, 'castle'));
create policy read_public on public.castle_members for select to anon, authenticated using (private.module_enabled(kingdom_id, 'castle'));
create policy read_public on public.castle_plans for select to anon, authenticated using (private.module_enabled(kingdom_id, 'castle'));
create policy read_public on public.kvk_seasons for select to anon, authenticated using (private.module_enabled(kingdom_id, 'kvk_ranking'));
create policy read_public on public.kvk_results for select to anon, authenticated using (private.module_enabled(kingdom_id, 'kvk_ranking'));
create policy read_public on public.buildings for select to anon, authenticated using (private.module_enabled(kingdom_id, 'buildings'));
create policy read_public on public.allocations for select to anon, authenticated
  using (exists (select 1 from public.buildings b where b.id = building_id));

revoke execute on function public.save_reigns(integer, jsonb), public.save_reign(integer, bigint, jsonb), public.dismiss_reign(bigint),
  public.set_castle_member(uuid, boolean, timestamptz), public.save_castle_plan(integer, timestamptz, uuid, text), public.start_kvk_season(integer),
  public.save_kvk_points(integer, jsonb, jsonb), public.save_kvk_base(integer, timestamptz, text, bigint, integer),
  public.save_building(integer, bigint, jsonb), public.assign_buildings(integer, jsonb) from public, anon, authenticated;
grant execute on function public.save_reign(integer, bigint, jsonb), public.dismiss_reign(bigint), public.set_castle_member(uuid, boolean, timestamptz),
  public.save_castle_plan(integer, timestamptz, uuid, text), public.save_kvk_base(integer, timestamptz, text, bigint, integer),
  public.save_building(integer, bigint, jsonb), public.assign_buildings(integer, jsonb) to authenticated;
grant execute on function public.save_reigns(integer, jsonb), public.start_kvk_season(integer), public.save_kvk_points(integer, jsonb, jsonb) to service_role;
