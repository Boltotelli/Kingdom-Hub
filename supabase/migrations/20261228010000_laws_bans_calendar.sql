-- Kingdom Hub, stage 2: dashboard, NAP laws, violations and bans, weekly calendar.
-- Published content is public while its module is on. Everything else needs a right on the module.

-- Dashboard --------------------------------------------------------------------

alter table public.kingdoms add column announcement text check (length(announcement) <= 2000),
  add column discord_url text check (discord_url ~ '^https://(discord\.gg|discord\.com)/\S+$');

-- Read from the source together with the rosters.
create table public.kingdom_info (
  kingdom_id integer primary key references public.kingdoms,
  king_name text,
  king_alliance text,
  king_role text,
  king_since timestamptz,
  kvk_opponent integer,
  kvk_prep_start timestamptz,
  observed_at timestamptz not null default now()
);

create table public.kingdom_events (
  kingdom_id integer not null references public.kingdoms,
  source_id bigint not null,
  name text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  primary key (kingdom_id, source_id, starts_at)
);

create function public.save_kingdom_page(p_kingdom integer, p_announcement text, p_discord_url text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.is_kingdom_admin(p_kingdom));
  update public.kingdoms set announcement = nullif(trim(p_announcement), ''), discord_url = nullif(trim(p_discord_url), '') where id = p_kingdom;
  perform private.audit(p_kingdom, 'kingdom_page_saved', null);
end $$;

create function public.save_kingdom_info(p_kingdom integer, p_info jsonb, p_events jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.kingdom_info
  select p_kingdom, i.king_name, i.king_alliance, i.king_role, i.king_since, i.kvk_opponent, i.kvk_prep_start, now()
  from jsonb_to_record(p_info) i(king_name text, king_alliance text, king_role text, king_since timestamptz,
    kvk_opponent integer, kvk_prep_start timestamptz)
  on conflict (kingdom_id) do update set king_name = excluded.king_name, king_alliance = excluded.king_alliance,
    king_role = excluded.king_role, king_since = excluded.king_since, kvk_opponent = excluded.kvk_opponent,
    kvk_prep_start = excluded.kvk_prep_start, observed_at = excluded.observed_at;

  -- Past events stay as an archive. Announced ones that the source no longer lists were moved or cancelled.
  delete from public.kingdom_events e where e.kingdom_id = p_kingdom and e.starts_at > now() and not exists (
    select 1 from jsonb_to_recordset(p_events) n(source_id bigint, starts_at timestamptz)
    where n.source_id = e.source_id and n.starts_at = e.starts_at);
  insert into public.kingdom_events (kingdom_id, source_id, name, starts_at, ends_at)
  select p_kingdom, n.source_id, n.name, n.starts_at, n.ends_at
  from jsonb_to_recordset(p_events) n(source_id bigint, name text, starts_at timestamptz, ends_at timestamptz)
  on conflict (kingdom_id, source_id, starts_at) do update set name = excluded.name, ends_at = excluded.ends_at;
end $$;

-- NAP laws -----------------------------------------------------------------------

create table public.laws (
  id bigint generated always as identity primary key,
  kingdom_id integer not null references public.kingdoms
);
create index on public.laws (kingdom_id);

-- The version without valid_to is in force. All others are the archive.
create table public.law_versions (
  law_id bigint not null references public.laws,
  version integer not null,
  kingdom_id integer not null references public.kingdoms,
  number integer not null check (number between 1 and 999),
  text text not null check (length(text) between 1 and 1000),
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  primary key (law_id, version)
);
create index on public.law_versions (kingdom_id);
create unique index on public.law_versions (law_id) where valid_to is null;

create table public.law_drafts (
  law_id bigint primary key references public.laws on delete cascade,
  kingdom_id integer not null references public.kingdoms,
  number integer not null check (number between 1 and 999),
  text text not null check (length(text) between 1 and 1000),
  remove boolean not null default false,
  updated_by uuid references public.accounts,
  updated_at timestamptz not null default now()
);
create index on public.law_drafts (kingdom_id);
create index on public.law_drafts (updated_by);

create function public.save_law_draft(p_kingdom integer, p_law bigint, p_number integer, p_text text, p_remove boolean default false)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_law bigint := p_law;
begin
  perform private.require(private.can(p_kingdom, 'laws', 'write'));
  if v_law is null then
    insert into public.laws (kingdom_id) values (p_kingdom) returning id into v_law;
  else
    perform private.require(exists (select 1 from public.laws where id = v_law and kingdom_id = p_kingdom));
  end if;
  insert into public.law_drafts (law_id, kingdom_id, number, text, remove, updated_by)
  values (v_law, p_kingdom, p_number, trim(p_text), p_remove, (private.me()).id)
  on conflict (law_id) do update set number = excluded.number, text = excluded.text, remove = excluded.remove,
    updated_by = excluded.updated_by, updated_at = now();
  return v_law;
end $$;

create function public.discard_law_draft(p_law bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.can((select kingdom_id from public.laws where id = p_law), 'laws', 'write'));
  delete from public.law_drafts where law_id = p_law;
  delete from public.laws l where l.id = p_law and not exists (select 1 from public.law_versions v where v.law_id = l.id);
end $$;

-- Publishes all drafts together, so the laws are never public in a half-changed state.
create function public.publish_laws(p_kingdom integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  perform private.require(private.can(p_kingdom, 'laws', 'write'));
  perform 1 from public.kingdoms where id = p_kingdom for update;
  update public.law_versions v set valid_to = now() from public.law_drafts d
    where d.kingdom_id = p_kingdom and v.law_id = d.law_id and v.valid_to is null;
  insert into public.law_versions (law_id, version, kingdom_id, number, text)
  select d.law_id, 1 + coalesce((select max(version) from public.law_versions v where v.law_id = d.law_id), 0), p_kingdom, d.number, d.text
  from public.law_drafts d where d.kingdom_id = p_kingdom and not d.remove;
  if exists (select 1 from public.law_versions where kingdom_id = p_kingdom and valid_to is null group by number having count(*) > 1) then
    raise exception 'law_number_taken' using errcode = '23505';
  end if;
  delete from public.law_drafts where kingdom_id = p_kingdom;
  get diagnostics v_count = row_count;
  delete from public.laws l where l.kingdom_id = p_kingdom and not exists (select 1 from public.law_versions v where v.law_id = l.id);
  perform private.audit(p_kingdom, 'laws_published', null, jsonb_build_object('changes', v_count));
  return v_count;
end $$;

-- Violations, warnings and bans ----------------------------------------------------

-- Set by hand, because the source cannot confirm that somebody left the kingdom. Bans rest from then on.
alter table public.players add column left_kingdom_at timestamptz;

-- Whoever shows up in a newer roster of the kingdom is back, and so are their bans.
create function private.player_returned() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.left_kingdom_at is not null and new.alliance_tag is not null and new.observed_at > old.left_kingdom_at then
    new.left_kingdom_at := null;
    insert into public.player_history (player_id, kingdom_id, field, old_value, new_value, observed_at)
    values (new.id, new.kingdom_id, 'kingdom', null, new.kingdom_id::text, new.observed_at);
  end if;
  return new;
end $$;
create trigger player_returned before update of alliance_tag on public.players
  for each row execute function private.player_returned();

create function public.set_player_left(p_player bigint, p_left boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.players;
begin
  select * into t from public.players where id = p_player for update;
  perform private.require(private.can(t.kingdom_id, 'players', 'write') or private.can(t.kingdom_id, 'bans', 'write'));
  if (t.left_kingdom_at is not null) = p_left then return; end if;
  update public.players set left_kingdom_at = case when p_left then now() end,
    alliance_tag = case when not p_left then alliance_tag end where id = p_player;
  insert into public.player_history (player_id, kingdom_id, field, old_value, new_value, observed_at)
  values (p_player, t.kingdom_id, 'kingdom', case when p_left then t.kingdom_id::text end, case when not p_left then t.kingdom_id::text end, now());
end $$;

create type public.incident_kind as enum ('violation', 'warning');
create type public.penalty_kind as enum ('nap_exclusion', 'minister_ban', 'event_exclusion');

-- Against a player or a whole alliance. Name and alliance are kept as they were at the time.
create table public.incidents (
  id bigint generated always as identity primary key,
  kingdom_id integer not null references public.kingdoms,
  kind public.incident_kind not null,
  player_id bigint,
  player_name text,
  alliance_tag text,
  happened_at timestamptz not null,
  description text not null check (length(description) between 1 and 2000),
  withdrawn boolean not null default false,
  created_by uuid references public.accounts,
  created_at timestamptz not null default now(),
  check (player_id is not null and player_name is not null or alliance_tag is not null)
);
create index on public.incidents (kingdom_id, happened_at desc);
create index on public.incidents (player_id);
create index on public.incidents (created_by);

create table public.incident_laws (
  incident_id bigint not null references public.incidents on delete cascade,
  law_id bigint not null references public.laws,
  primary key (incident_id, law_id)
);
create index on public.incident_laws (law_id);

create table public.penalties (
  id bigint generated always as identity primary key,
  kingdom_id integer not null references public.kingdoms,
  kind public.penalty_kind not null,
  player_id bigint,
  player_name text,
  alliance_tag text,
  reason text not null check (length(reason) between 1 and 2000),
  decided_by text not null check (length(decided_by) between 1 and 200),
  starts_at timestamptz not null,
  ends_at timestamptz check (ends_at > starts_at),
  lifted_at timestamptz,
  lifted_reason text check (length(lifted_reason) <= 1000),
  internal_note text check (length(internal_note) <= 4000),
  created_by uuid references public.accounts,
  created_at timestamptz not null default now(),
  check (player_id is not null and player_name is not null or alliance_tag is not null)
);
create index on public.penalties (kingdom_id, starts_at desc);
create index on public.penalties (player_id);
create index on public.penalties (created_by);

create table public.penalty_laws (
  penalty_id bigint not null references public.penalties on delete cascade,
  law_id bigint not null references public.laws,
  primary key (penalty_id, law_id)
);
create index on public.penalty_laws (law_id);

create table public.penalty_incidents (
  penalty_id bigint not null references public.penalties on delete cascade,
  incident_id bigint not null references public.incidents,
  primary key (penalty_id, incident_id)
);
create index on public.penalty_incidents (incident_id);

-- Files stay private until somebody releases them after checking them for private data.
create table public.evidence (
  id uuid primary key default gen_random_uuid(),
  penalty_id bigint not null references public.penalties,
  path text not null unique,
  caption text check (length(caption) <= 200),
  released boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.evidence (penalty_id);

-- Fills in who it is about: the known player, or the name typed by hand for an unknown ID.
create function private.subject(p_data jsonb, out player_id bigint, out player_name text, out alliance_tag text)
language plpgsql stable set search_path = '' as $$
begin
  player_id := (p_data->>'player_id')::bigint;
  alliance_tag := nullif(trim(p_data->>'alliance_tag'), '');
  if player_id is not null then
    player_name := nullif(trim(p_data->>'player_name'), '');
    select p.name, p.alliance_tag into player_name, alliance_tag from public.players p where p.id = player_id;
    if not found then
      player_name := nullif(trim(p_data->>'player_name'), '');
      alliance_tag := nullif(trim(p_data->>'alliance_tag'), '');
    end if;
    if player_name is null then raise exception 'player_unknown' using errcode = '22023'; end if;
  elsif alliance_tag is null then raise exception 'subject_missing' using errcode = '22023';
  end if;
end $$;

create function private.check_laws(p_kingdom integer, p_data jsonb) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require(not exists (
    select 1 from jsonb_array_elements_text(coalesce(p_data->'laws', '[]')) x
    where not exists (select 1 from public.laws l where l.id = x::bigint and l.kingdom_id = p_kingdom)));
end $$;

create function public.save_incident(p_kingdom integer, p_id bigint, p_data jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint := p_id; s record;
begin
  perform private.require(private.can(p_kingdom, 'bans', 'write'));
  perform private.check_laws(p_kingdom, p_data);
  if v_id is null then
    select * into s from private.subject(p_data);
    insert into public.incidents (kingdom_id, kind, player_id, player_name, alliance_tag, happened_at, description, created_by)
    values (p_kingdom, (p_data->>'kind')::public.incident_kind, s.player_id, s.player_name, s.alliance_tag,
      (p_data->>'happened_at')::timestamptz, trim(p_data->>'description'), (private.me()).id) returning id into v_id;
  else
    update public.incidents set kind = (p_data->>'kind')::public.incident_kind, happened_at = (p_data->>'happened_at')::timestamptz,
      description = trim(p_data->>'description'), withdrawn = coalesce((p_data->>'withdrawn')::boolean, false)
    where id = v_id and kingdom_id = p_kingdom;
    perform private.require(found);
    perform private.audit(p_kingdom, 'incident_changed', v_id::text);
  end if;
  delete from public.incident_laws where incident_id = v_id;
  insert into public.incident_laws select distinct v_id, x::bigint from jsonb_array_elements_text(coalesce(p_data->'laws', '[]')) x;
  return v_id;
end $$;

create function public.save_penalty(p_kingdom integer, p_id bigint, p_data jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint := p_id; s record;
begin
  perform private.require(private.can(p_kingdom, 'bans', 'write'));
  perform private.check_laws(p_kingdom, p_data);
  perform private.require(not exists (
    select 1 from jsonb_array_elements_text(coalesce(p_data->'incidents', '[]')) x
    where not exists (select 1 from public.incidents i where i.id = x::bigint and i.kingdom_id = p_kingdom)));
  if v_id is null then
    select * into s from private.subject(p_data);
    insert into public.penalties (kingdom_id, kind, player_id, player_name, alliance_tag, reason, decided_by, starts_at, ends_at, internal_note, created_by)
    values (p_kingdom, (p_data->>'kind')::public.penalty_kind, s.player_id, s.player_name, s.alliance_tag, trim(p_data->>'reason'),
      trim(p_data->>'decided_by'), (p_data->>'starts_at')::timestamptz, (p_data->>'ends_at')::timestamptz,
      nullif(trim(p_data->>'internal_note'), ''), (private.me()).id) returning id into v_id;
  else
    update public.penalties set kind = (p_data->>'kind')::public.penalty_kind, reason = trim(p_data->>'reason'),
      decided_by = trim(p_data->>'decided_by'), starts_at = (p_data->>'starts_at')::timestamptz,
      ends_at = (p_data->>'ends_at')::timestamptz, internal_note = nullif(trim(p_data->>'internal_note'), '')
    where id = v_id and kingdom_id = p_kingdom;
    perform private.require(found);
  end if;
  delete from public.penalty_laws where penalty_id = v_id;
  insert into public.penalty_laws select distinct v_id, x::bigint from jsonb_array_elements_text(coalesce(p_data->'laws', '[]')) x;
  delete from public.penalty_incidents where penalty_id = v_id;
  insert into public.penalty_incidents select distinct v_id, x::bigint from jsonb_array_elements_text(coalesce(p_data->'incidents', '[]')) x;
  perform private.audit(p_kingdom, case when p_id is null then 'ban_created' else 'ban_changed' end, v_id::text,
    jsonb_build_object('kind', p_data->>'kind', 'until', p_data->>'ends_at'));
  return v_id;
end $$;

create function public.lift_penalty(p_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_kingdom integer := (select kingdom_id from public.penalties where id = p_id);
begin
  perform private.require(private.can(v_kingdom, 'bans', 'write'));
  update public.penalties set lifted_at = now(), lifted_reason = nullif(trim(p_reason), '') where id = p_id and lifted_at is null;
  perform private.audit(v_kingdom, 'ban_lifted', p_id::text);
end $$;

-- The only way to read bans, for visitors as well. Internal fields are filled for accounts with the right.
create function public.list_penalties(p_kingdom integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'kind', p.kind, 'player_id', p.player_id, 'player_name', p.player_name, 'alliance_tag', p.alliance_tag,
      'current_alliance', pl.alliance_tag, 'reason', p.reason, 'decided_by', p.decided_by, 'starts_at', p.starts_at, 'ends_at', p.ends_at,
      'lifted_at', p.lifted_at, 'lifted_reason', p.lifted_reason,
      -- Computed at every read, so a ban ends to the second without any job.
      'status', case when p.lifted_at is not null then 'lifted' when p.ends_at <= now() then 'expired'
        when p.starts_at > now() then 'planned' when pl.left_kingdom_at is not null then 'resting' else 'active' end,
      'laws', (select coalesce(jsonb_agg(law_id order by law_id), '[]') from public.penalty_laws x where x.penalty_id = p.id),
      'evidence', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'path', e.path, 'caption', e.caption, 'released', e.released)
        order by e.created_at), '[]') from public.evidence e where e.penalty_id = p.id and (e.released or rights.internal)),
      'internal_note', case when rights.internal then p.internal_note end,
      'incidents', case when rights.internal then
        (select coalesce(jsonb_agg(incident_id), '[]') from public.penalty_incidents x where x.penalty_id = p.id) end
    ) order by p.starts_at desc, p.id desc), '[]')
  from (select private.can(p_kingdom, 'bans', 'read') as internal) rights
  join public.penalties p on p.kingdom_id = p_kingdom
  left join public.players pl on pl.id = p.player_id
  where private.module_enabled(p_kingdom, 'bans')
$$;

create function public.save_evidence(p_penalty bigint, p_path text, p_caption text, p_released boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_kingdom integer := (select kingdom_id from public.penalties where id = p_penalty);
begin
  perform private.require(private.can(v_kingdom, 'bans', 'write') and p_path like v_kingdom || '/%'
    and not exists (select 1 from public.evidence where path = p_path and penalty_id <> p_penalty));
  insert into public.evidence (penalty_id, path, caption, released) values (p_penalty, p_path, nullif(trim(p_caption), ''), p_released)
  on conflict (path) do update set caption = excluded.caption, released = excluded.released;
  perform private.audit(v_kingdom, case when p_released then 'evidence_released' else 'evidence_saved' end, p_penalty::text);
end $$;

create function public.delete_evidence(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_penalty public.penalties;
begin
  select p.* into v_penalty from public.evidence e join public.penalties p on p.id = e.penalty_id where e.id = p_id;
  perform private.require(private.can(v_penalty.kingdom_id, 'bans', 'write'));
  delete from public.evidence where id = p_id;
  perform private.audit(v_penalty.kingdom_id, 'evidence_deleted', v_penalty.id::text);
end $$;

-- Files are stored as <kingdom>/<random name>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 3145728, '{image/jpeg}');

create function private.file_right(p_name text, p_level public.grant_level) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when p_name ~ '^\d{1,6}/[0-9a-f-]{36}\.jpg$' then private.can(split_part(p_name, '/', 1)::integer, 'bans', p_level) else false end
$$;
create function private.file_released(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.evidence e join public.penalties p on p.id = e.penalty_id
    where e.path = p_name and e.released and private.module_enabled(p.kingdom_id, 'bans'))
$$;
create policy evidence_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'evidence' and private.file_released(name));
create policy evidence_read_internal on storage.objects for select to authenticated
  using (bucket_id = 'evidence' and private.file_right(name, 'read'));
create policy evidence_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'evidence' and private.file_right(name, 'write'));
create policy evidence_delete on storage.objects for delete to authenticated
  using (bucket_id = 'evidence' and private.file_right(name, 'write'));

-- Calendar ---------------------------------------------------------------------------

-- One row is a single event or a series. Occurrences start at starts_at and repeat until ends_at.
create table public.event_series (
  id bigint generated always as identity primary key,
  kingdom_id integer not null references public.kingdoms,
  alliance_id uuid,
  kind text not null check (kind in ('bear_trap', 'swordland', 'summit_league', 'tri_alliance', 'other')),
  title text check (length(title) between 1 and 80),
  -- Trap number, or legion 1 or 2.
  slot smallint check (slot >= 1 and (slot <= 2 or kind = 'bear_trap')),
  round text check (round is null or kind = 'summit_league' and round ~ '^(Qualifier [1-4]|Championship [1-3]|Final)$'),
  starts_at timestamptz not null,
  duration_minutes integer not null check (duration_minutes between 5 and 10080),
  every_days smallint check (every_days between 1 and 56),
  ends_at timestamptz,
  created_by uuid references public.accounts,
  foreign key (alliance_id, kingdom_id) references public.alliances (id, kingdom_id),
  check (kind = 'other' and title is not null or kind <> 'other' and alliance_id is not null and slot is not null)
);
create index on public.event_series (kingdom_id);
create index on public.event_series (alliance_id, kingdom_id);
create index on public.event_series (created_by);

create table public.event_exceptions (
  series_id bigint not null references public.event_series on delete cascade,
  occurrence timestamptz not null,
  new_start timestamptz, -- empty: cancelled
  primary key (series_id, occurrence)
);

-- Accounts of an alliance edit only their own events. Accounts without an alliance edit those of the kingdom.
create function private.can_calendar(p_kingdom integer, p_alliance uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can(p_kingdom, 'calendar', 'write')
    and (private.is_kingdom_admin(p_kingdom) or (private.me()).alliance_id is not distinct from p_alliance)
$$;

create function private.on_grid(s public.event_series, p_at timestamptz) returns boolean
language sql immutable set search_path = '' as $$
  select p_at >= s.starts_at and (s.ends_at is null or p_at < s.ends_at)
    and case when s.every_days is null then p_at = s.starts_at
      else extract(epoch from p_at - s.starts_at)::bigint % (s.every_days * 86400) = 0 end
$$;

-- Changing a series that has already started ends it now and continues as a new one, so the past stays as it was.
create function public.save_event(p_kingdom integer, p_id bigint, p_data jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare o public.event_series; n public.event_series;
begin
  n := jsonb_populate_record(null::public.event_series, p_data - 'id' - 'created_by');
  n.kingdom_id := p_kingdom;
  n.title := nullif(trim(n.title), '');
  perform private.require(private.can_calendar(p_kingdom, n.alliance_id));
  if p_id is not null then
    select * into o from public.event_series where id = p_id for update;
    perform private.require(o.id is not null and o.kingdom_id = p_kingdom and private.can_calendar(p_kingdom, o.alliance_id));
    if o.ends_at <= now() then raise exception 'event_in_past' using errcode = '22023'; end if;
  end if;

  if n.starts_at < now() then
    if n.every_days is not null then
      n.starts_at := n.starts_at + ceil(extract(epoch from now() - n.starts_at) / (n.every_days * 86400))::integer * n.every_days * interval '24 hours';
    elsif p_id is not null then raise exception 'event_in_past' using errcode = '22023';
    end if;
  end if;
  if n.ends_at <= n.starts_at then raise exception 'end_before_start' using errcode = '22023'; end if;

  if o.id is not null and o.starts_at >= now() then
    update public.event_series set alliance_id = n.alliance_id, kind = n.kind, title = n.title, slot = n.slot, round = n.round,
      starts_at = n.starts_at, duration_minutes = n.duration_minutes, every_days = n.every_days, ends_at = n.ends_at
    where id = o.id returning * into n;
    delete from public.event_exceptions e where e.series_id = n.id and not private.on_grid(n, e.occurrence);
    return n.id;
  end if;
  if o.id is not null and o.every_days is null then raise exception 'event_in_past' using errcode = '22023'; end if;

  insert into public.event_series (kingdom_id, alliance_id, kind, title, slot, round, starts_at, duration_minutes, every_days, ends_at, created_by)
  values (n.kingdom_id, n.alliance_id, n.kind, n.title, n.slot, n.round, n.starts_at, n.duration_minutes, n.every_days, n.ends_at, (private.me()).id)
  returning * into n;
  if o.id is not null then
    -- Single changes to coming dates move along if the date still exists.
    insert into public.event_exceptions select n.id, e.occurrence, e.new_start from public.event_exceptions e
      where e.series_id = o.id and e.occurrence >= now() and private.on_grid(n, e.occurrence);
    delete from public.event_exceptions where series_id = o.id and occurrence >= now();
    update public.event_series set ends_at = now() where id = o.id;
  end if;
  return n.id;
end $$;

create function public.end_event(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.event_series;
begin
  select * into s from public.event_series where id = p_id for update;
  perform private.require(s.id is not null and private.can_calendar(s.kingdom_id, s.alliance_id));
  if s.starts_at >= now() then delete from public.event_series where id = p_id;
  elsif s.every_days is null then raise exception 'event_in_past' using errcode = '22023';
  else
    delete from public.event_exceptions where series_id = p_id and occurrence >= now();
    update public.event_series set ends_at = least(ends_at, now()) where id = p_id;
  end if;
end $$;

-- Moves or cancels one date of a series. Neither: back to the regular time.
create function public.change_occurrence(p_id bigint, p_occurrence timestamptz, p_new_start timestamptz, p_cancelled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.event_series;
begin
  select * into s from public.event_series where id = p_id for update;
  perform private.require(s.id is not null and private.can_calendar(s.kingdom_id, s.alliance_id));
  if not private.on_grid(s, p_occurrence) or p_occurrence < now() or p_new_start < now() then
    raise exception 'event_in_past' using errcode = '22023';
  end if;
  delete from public.event_exceptions where series_id = p_id and occurrence = p_occurrence;
  if p_cancelled or p_new_start is not null then
    insert into public.event_exceptions values (p_id, p_occurrence, case when not p_cancelled then p_new_start end);
  end if;
end $$;

-- Row level security -------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['kingdom_info','kingdom_events','laws','law_versions','law_drafts','incidents','incident_laws','penalties',
    'penalty_laws','penalty_incidents','evidence','event_series','event_exceptions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

grant select on public.kingdom_info, public.kingdom_events, public.law_versions, public.event_series, public.event_exceptions to anon, authenticated;
grant select on public.law_drafts, public.incidents, public.incident_laws to authenticated;

create policy read_all on public.kingdom_info for select to anon, authenticated using (true);
create policy read_all on public.kingdom_events for select to anon, authenticated using (private.module_enabled(kingdom_id, 'calendar'));
create policy read_public on public.law_versions for select to anon, authenticated using (private.module_enabled(kingdom_id, 'laws'));
create policy read_module on public.law_drafts for select to authenticated using (private.can(kingdom_id, 'laws', 'read'));
create policy read_module on public.incidents for select to authenticated using (private.can(kingdom_id, 'bans', 'read'));
create policy read_module on public.incident_laws for select to authenticated
  using (exists (select 1 from public.incidents i where i.id = incident_id));
create policy read_public on public.event_series for select to anon, authenticated using (private.module_enabled(kingdom_id, 'calendar'));
create policy read_public on public.event_exceptions for select to anon, authenticated
  using (exists (select 1 from public.event_series s where s.id = series_id));

revoke execute on all functions in schema private from public;
revoke execute on function public.save_kingdom_page(integer, text, text), public.save_kingdom_info(integer, jsonb, jsonb),
  public.save_law_draft(integer, bigint, integer, text, boolean), public.discard_law_draft(bigint), public.publish_laws(integer),
  public.set_player_left(bigint, boolean), public.save_incident(integer, bigint, jsonb), public.save_penalty(integer, bigint, jsonb),
  public.lift_penalty(bigint, text), public.list_penalties(integer), public.save_evidence(bigint, text, text, boolean),
  public.delete_evidence(uuid), public.save_event(integer, bigint, jsonb), public.end_event(bigint),
  public.change_occurrence(bigint, timestamptz, timestamptz, boolean) from public, anon, authenticated;
grant execute on function private.module_enabled(integer, text), private.file_released(text) to anon, authenticated;
grant execute on function private.file_right(text, public.grant_level) to authenticated;
grant execute on function public.list_penalties(integer) to anon;
grant execute on function public.save_kingdom_page(integer, text, text),
  public.save_law_draft(integer, bigint, integer, text, boolean), public.discard_law_draft(bigint), public.publish_laws(integer),
  public.set_player_left(bigint, boolean), public.save_incident(integer, bigint, jsonb), public.save_penalty(integer, bigint, jsonb),
  public.lift_penalty(bigint, text), public.list_penalties(integer), public.save_evidence(bigint, text, text, boolean),
  public.delete_evidence(uuid), public.save_event(integer, bigint, jsonb), public.end_event(bigint),
  public.change_occurrence(bigint, timestamptz, timestamptz, boolean) to authenticated;
grant execute on function public.save_kingdom_info(integer, jsonb, jsonb) to service_role;

-- The laws of 1129, word for word. They are drafts until somebody publishes them.
do $$
declare v_number integer := 0; v_text text; v_law bigint;
begin
  foreach v_text in array array[
    'No attacking, scouting, rallying NAP cities or gathering tiles (Except as per event)',
    'No attacking NAP banners or buildings',
    'No dropping tag to violate NAP',
    'No placing banners to block NAP access to outposts',
    'Outposts open for battle',
    'Sanc/Forts NAP assigned. Fort 2 open for power adjusted battle.',
    'Castle rotation decided by NAP leadership',
    'No poaching members, but members can choose freely where they want to be',
    'No harassment, intimidation, or public targeting of members/alliances',
    'Kingdom appointments first come first serve. Voluntary swaps among members permitted.',
    'Violations to be discussed in NAP. Repeat offenders get the boot.',
    'Play your game, but support KVK and kingdom wide events.'] loop
    v_number := v_number + 1;
    insert into public.laws (kingdom_id) values (1129) returning id into v_law;
    insert into public.law_drafts (law_id, kingdom_id, number, text) values (v_law, 1129, v_number, v_text);
  end loop;
end $$;
