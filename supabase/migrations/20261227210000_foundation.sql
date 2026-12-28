-- Kingdom Hub, stage 1: tenants, accounts, rights, players, sync bookkeeping.
-- Reads go through row level security. Writes go through the functions below, never directly to tables.

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

create type public.account_role as enum ('super_admin', 'kingdom_admin', 'alliance_admin', 'member');
create type public.grant_level as enum ('read', 'write');

create table public.modules (
  key text primary key,
  position smallint not null unique
);
insert into public.modules (key, position) values
  ('players', 1), ('calendar', 2), ('laws', 3), ('bans', 4), ('castle', 5), ('buildings', 6),
  ('kvk_ranking', 7), ('event_ministers', 8), ('kvk_ministers', 9), ('fdt', 10), ('redeemer', 11);

create table public.kingdoms (
  id integer primary key check (id > 0),
  languages text[] not null default '{en}' check ('en' = any (languages)),
  created_at timestamptz not null default now()
);

create table public.kingdom_modules (
  kingdom_id integer not null references public.kingdoms,
  module text not null references public.modules,
  enabled boolean not null default false,
  primary key (kingdom_id, module)
);

-- Alliance tags are case sensitive: PxL and pxl are different alliances.
create table public.alliances (
  id uuid primary key default gen_random_uuid(),
  kingdom_id integer not null references public.kingdoms,
  tag text not null check (tag ~ '^\S{1,8}$'),
  name text not null check (length(name) between 1 and 60),
  is_nap boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (kingdom_id, tag),
  unique (id, kingdom_id)
);

-- user_id stays empty until the person opens their one-time link and sets a password.
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users on delete set null,
  username text not null unique check (username ~ '^[a-z0-9][a-z0-9_.-]{2,31}$'),
  role public.account_role not null,
  kingdom_id integer references public.kingdoms,
  alliance_id uuid,
  disabled boolean not null default false,
  created_by uuid references public.accounts,
  created_at timestamptz not null default now(),
  foreign key (alliance_id, kingdom_id) references public.alliances (id, kingdom_id),
  check ((role = 'super_admin') = (kingdom_id is null)),
  check (role <> 'alliance_admin' or alliance_id is not null)
);
create index on public.accounts (kingdom_id, alliance_id);
create index on public.accounts (created_by);

create table public.module_grants (
  account_id uuid not null references public.accounts on delete cascade,
  module text not null references public.modules,
  level public.grant_level not null,
  primary key (account_id, module)
);

create table public.account_links (
  token_hash text primary key,
  account_id uuid not null references public.accounts on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.account_links (account_id);

create table public.players (
  id bigint primary key check (id > 0),
  kingdom_id integer not null references public.kingdoms,
  name text not null,
  power bigint check (power >= 0),
  alliance_tag text,
  town_center smallint,
  last_active_at timestamptz,
  power_changed_at timestamptz,
  observed_at timestamptz not null,
  first_seen_at timestamptz not null default now(),
  -- Entered by hand. The import never touches this column.
  note text check (length(note) <= 500)
);
create index on public.players (kingdom_id, power desc nulls last);
create index on public.players (kingdom_id, alliance_tag);

create table public.player_history (
  id bigint generated always as identity primary key,
  player_id bigint not null references public.players on delete cascade,
  kingdom_id integer not null references public.kingdoms,
  field text not null check (field in ('name', 'alliance', 'kingdom')),
  old_value text,
  new_value text,
  observed_at timestamptz not null
);
create index on public.player_history (player_id, observed_at desc);
create index on public.player_history (kingdom_id);

-- Every alliance whose roster is imported, NAP or not.
create table public.roster_sources (
  kingdom_id integer not null references public.kingdoms,
  tag text not null,
  name text,
  power bigint,
  member_count integer,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  primary key (kingdom_id, tag)
);

create table public.sync_runs (
  id bigint generated always as identity primary key,
  kingdom_id integer not null references public.kingdoms,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  rosters_ok integer not null default 0,
  rosters_failed integer not null default 0,
  players_seen integer not null default 0,
  error text
);
create index on public.sync_runs (kingdom_id, started_at desc);

create table public.audit_events (
  id bigint generated always as identity primary key,
  kingdom_id integer references public.kingdoms,
  actor_id uuid references public.accounts,
  action text not null,
  target text,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.audit_events (kingdom_id, created_at desc);
create index on public.audit_events (actor_id);

-- Rights ---------------------------------------------------------------------

create function private.me() returns public.accounts
language sql stable security definer set search_path = '' as $$
  select a.* from public.accounts a where a.user_id = (select auth.uid()) and not a.disabled
$$;

create function private.module_enabled(p_kingdom integer, p_module text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from public.kingdom_modules where kingdom_id = p_kingdom and module = p_module), false)
$$;

-- A disabled module is closed for everyone, super admins included.
create function private.can(p_kingdom integer, p_module text, p_level public.grant_level) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.module_enabled(p_kingdom, p_module) and exists (
    select 1 from public.accounts a
    where a.user_id = (select auth.uid()) and not a.disabled and (
      a.role = 'super_admin'
      or a.kingdom_id = p_kingdom and (
        a.role = 'kingdom_admin'
        or exists (select 1 from public.module_grants g
                   where g.account_id = a.id and g.module = p_module and g.level >= p_level))))
$$;

create function private.is_super() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.accounts where user_id = (select auth.uid()) and not disabled and role = 'super_admin')
$$;

create function private.is_kingdom_admin(p_kingdom integer) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.accounts where user_id = (select auth.uid()) and not disabled
    and (role = 'super_admin' or role = 'kingdom_admin' and kingdom_id = p_kingdom))
$$;

create function private.can_manage(p_role public.account_role, p_kingdom integer, p_alliance uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.accounts a where a.user_id = (select auth.uid()) and not a.disabled and (
      a.role = 'super_admin'
      or a.role = 'kingdom_admin' and a.kingdom_id = p_kingdom and p_role in ('alliance_admin', 'member')
      or a.role = 'alliance_admin' and a.kingdom_id = p_kingdom and a.alliance_id = p_alliance and p_role = 'member'))
$$;

create function private.sees_account(p_account uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.accounts t where t.id = p_account
    and (t.user_id = (select auth.uid()) and not t.disabled or private.can_manage(t.role, t.kingdom_id, t.alliance_id)))
$$;

create function private.audit(p_kingdom integer, p_action text, p_target text, p_detail jsonb default '{}') returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_events (kingdom_id, actor_id, action, target, detail)
  values (p_kingdom, (private.me()).id, p_action, p_target, p_detail)
$$;

create function private.require(p_ok boolean) returns void
language plpgsql set search_path = '' as $$
begin
  if p_ok is not true then raise exception 'not_allowed' using errcode = '42501'; end if;
end $$;

-- Row level security ---------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['modules','kingdoms','kingdom_modules','alliances','accounts','module_grants','account_links',
    'players','player_history','roster_sources','sync_runs','audit_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

grant select on public.modules, public.kingdoms, public.kingdom_modules, public.alliances to anon, authenticated;
grant select on public.accounts, public.module_grants, public.players, public.player_history,
  public.roster_sources, public.sync_runs, public.audit_events to authenticated;

create policy read_all on public.modules for select to anon, authenticated using (true);
create policy read_all on public.kingdoms for select to anon, authenticated using (true);
create policy read_all on public.kingdom_modules for select to anon, authenticated using (true);
create policy read_active on public.alliances for select to anon, authenticated using (active or (select private.is_super()));
create policy read_managed on public.accounts for select to authenticated using (private.sees_account(id));
create policy read_managed on public.module_grants for select to authenticated using (private.sees_account(account_id));
create policy read_module on public.players for select to authenticated using (private.can(kingdom_id, 'players', 'read'));
create policy read_module on public.player_history for select to authenticated using (private.can(kingdom_id, 'players', 'read'));
create policy read_module on public.roster_sources for select to authenticated using (private.can(kingdom_id, 'players', 'read'));
create policy read_module on public.sync_runs for select to authenticated using (private.can(kingdom_id, 'players', 'read'));
create policy read_admin on public.audit_events for select to authenticated
  using ((select private.is_super()) or private.is_kingdom_admin(kingdom_id));

-- Accounts -------------------------------------------------------------------

create function private.new_link(p_account uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from public.account_links where account_id = p_account and used_at is null;
  insert into public.account_links (token_hash, account_id, expires_at)
  values (encode(extensions.digest(v_token, 'sha256'), 'hex'), p_account, now() + interval '7 days');
  return v_token;
end $$;

-- Replaces the rights of an account. Nobody can hand out more than they hold,
-- and rights the caller does not hold stay as they are.
create function private.write_grants(p_account uuid, p_kingdom integer, p_grants jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me public.accounts := private.me(); v_all boolean := v_me.role in ('super_admin', 'kingdom_admin');
begin
  if exists (
    select 1 from jsonb_each_text(p_grants) g
    left join public.module_grants mine on mine.account_id = v_me.id and mine.module = g.key
    where not v_all and (mine.level is null or mine.level < g.value::public.grant_level)
      and not exists (select 1 from public.module_grants old
                      where old.account_id = p_account and old.module = g.key and old.level = g.value::public.grant_level)
  ) then raise exception 'grant_exceeds_own' using errcode = '42501'; end if;

  delete from public.module_grants t where t.account_id = p_account and not (p_grants ? t.module)
    and (v_all or exists (select 1 from public.module_grants mine
                          where mine.account_id = v_me.id and mine.module = t.module and mine.level >= t.level));
  insert into public.module_grants (account_id, module, level)
  select p_account, key, value::public.grant_level from jsonb_each_text(p_grants)
  on conflict (account_id, module) do update set level = excluded.level;
end $$;

create function public.my_account() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'username', a.username, 'role', a.role, 'kingdom_id', a.kingdom_id,
    'alliance_id', a.alliance_id,
    'grants', coalesce((select jsonb_object_agg(g.module, g.level) from public.module_grants g where g.account_id = a.id), '{}'))
  from public.accounts a where a.user_id = (select auth.uid()) and not a.disabled
$$;

create function public.create_account(p_kingdom integer, p_username text, p_role public.account_role,
  p_alliance uuid default null, p_grants jsonb default '{}') returns text
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_name text := lower(trim(p_username));
begin
  perform private.require(private.can_manage(p_role, p_kingdom, p_alliance));
  insert into public.accounts (username, role, kingdom_id, alliance_id, created_by)
  values (v_name, p_role, case when p_role <> 'super_admin' then p_kingdom end,
    case when p_role <> 'super_admin' then p_alliance end, (private.me()).id) returning id into v_id;
  perform private.write_grants(v_id, p_kingdom, p_grants);
  perform private.audit(p_kingdom, 'account_created', v_name, jsonb_build_object('role', p_role, 'grants', p_grants));
  return private.new_link(v_id);
end $$;

create function public.create_account_link(p_account uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare t public.accounts;
begin
  select * into t from public.accounts where id = p_account;
  perform private.require(t.id is not null and not t.disabled and private.can_manage(t.role, t.kingdom_id, t.alliance_id));
  perform private.audit(t.kingdom_id, 'account_link_created', t.username);
  return private.new_link(t.id);
end $$;

create function public.update_account(p_account uuid, p_role public.account_role, p_alliance uuid, p_disabled boolean, p_grants jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.accounts;
begin
  select * into t from public.accounts where id = p_account for update;
  -- Both the current and the new role must be within reach, and nobody edits their own account.
  perform private.require(t.id is not null and t.id <> (private.me()).id
    and private.can_manage(t.role, t.kingdom_id, t.alliance_id)
    and private.can_manage(p_role, t.kingdom_id, p_alliance));
  if (t.role = 'super_admin') <> (p_role = 'super_admin') then raise exception 'super_admin_role_is_fixed' using errcode = '22023'; end if;
  update public.accounts set role = p_role, alliance_id = case when p_role <> 'super_admin' then p_alliance end, disabled = p_disabled
    where id = p_account;
  perform private.write_grants(p_account, t.kingdom_id, p_grants);
  if p_disabled then
    delete from auth.sessions where user_id = t.user_id;
    delete from public.account_links where account_id = t.id and used_at is null;
  end if;
  perform private.audit(t.kingdom_id, 'account_updated', t.username,
    jsonb_build_object('role', p_role, 'disabled', p_disabled, 'grants', p_grants));
end $$;

-- Called only by the account-link Edge Function with the service key.
create function public.link_inspect(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('username', a.username, 'is_new', a.user_id is null)
  from public.account_links l join public.accounts a on a.id = l.account_id
  where l.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    and l.used_at is null and l.expires_at > now() and not a.disabled
$$;

create function public.link_claim(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  with used as (
    update public.account_links l set used_at = now()
    from public.accounts a
    where a.id = l.account_id and not a.disabled and l.used_at is null and l.expires_at > now()
      and l.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    returning a.id, a.username, a.user_id)
  select to_jsonb(used) into v from used;
  return v;
end $$;

create function public.link_finish(p_token text, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_hash text := encode(extensions.digest(p_token, 'sha256'), 'hex');
begin
  if p_user is null then
    update public.account_links set used_at = null where token_hash = v_hash;
  else
    update public.accounts a set user_id = p_user from public.account_links l where l.token_hash = v_hash and a.id = l.account_id;
    delete from auth.sessions where user_id = p_user;
    insert into public.audit_events (kingdom_id, actor_id, action, target)
    select a.kingdom_id, a.id, 'password_set', a.username from public.accounts a where a.user_id = p_user;
  end if;
end $$;

-- Kingdom settings -----------------------------------------------------------

create function public.set_module(p_kingdom integer, p_module text, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.is_super());
  insert into public.kingdom_modules values (p_kingdom, p_module, p_enabled)
  on conflict (kingdom_id, module) do update set enabled = excluded.enabled;
  perform private.audit(p_kingdom, 'module_changed', p_module, jsonb_build_object('enabled', p_enabled));
end $$;

create function public.set_languages(p_kingdom integer, p_languages text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.is_super());
  update public.kingdoms set languages = p_languages where id = p_kingdom;
  perform private.audit(p_kingdom, 'languages_changed', null, jsonb_build_object('languages', p_languages));
end $$;

create function public.save_alliance(p_kingdom integer, p_tag text, p_name text, p_is_nap boolean, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require(private.is_super());
  insert into public.alliances (kingdom_id, tag, name, is_nap, active) values (p_kingdom, trim(p_tag), trim(p_name), p_is_nap, p_active)
  on conflict (kingdom_id, tag) do update set name = excluded.name, is_nap = excluded.is_nap, active = excluded.active;
  insert into public.roster_sources (kingdom_id, tag, name) values (p_kingdom, trim(p_tag), trim(p_name)) on conflict do nothing;
  perform private.audit(p_kingdom, 'alliance_saved', trim(p_tag), jsonb_build_object('nap', p_is_nap, 'active', p_active));
end $$;

create function public.set_player_note(p_player bigint, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_kingdom integer;
begin
  select kingdom_id into v_kingdom from public.players where id = p_player;
  perform private.require(private.can(v_kingdom, 'players', 'write'));
  update public.players set note = nullif(trim(p_note), '') where id = p_player;
end $$;

-- Import ---------------------------------------------------------------------

-- NAP rosters are due after 55 minutes, all others after 24 hours. Oldest first.
create function public.due_rosters(p_kingdom integer, p_limit integer) returns table (tag text, is_nap boolean)
language sql stable security definer set search_path = '' as $$
  select s.tag, coalesce(a.is_nap and a.active, false) from public.roster_sources s
  left join public.alliances a on a.kingdom_id = s.kingdom_id and a.tag = s.tag
  where s.kingdom_id = p_kingdom and (s.last_attempt_at is null or s.last_attempt_at < now() -
    case when a.is_nap and a.active then interval '55 minutes' else interval '24 hours' end)
  order by 2 desc, s.last_attempt_at nulls first, s.power desc nulls last limit p_limit
$$;

create function public.save_roster_sources(p_kingdom integer, p_rows jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.roster_sources (kingdom_id, tag, name, power, member_count)
  select p_kingdom, r.tag, r.name, r.power, r.member_count
  from jsonb_to_recordset(p_rows) r(tag text, name text, power bigint, member_count integer)
  on conflict (kingdom_id, tag) do update
    set name = excluded.name, power = excluded.power, member_count = excluded.member_count
$$;

create function public.roster_failed(p_kingdom integer, p_tag text, p_error text) returns void
language sql security definer set search_path = '' as $$
  update public.roster_sources set last_attempt_at = now(), last_error = left(p_error, 300)
  where kingdom_id = p_kingdom and tag = p_tag
$$;

-- Applies one complete roster. An incomplete one is refused, so a bad API answer never looks like a transfer.
create function public.apply_roster(p_kingdom integer, p_tag text, p_observed_at timestamptz, p_expected integer, p_members jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  create temp table if not exists roster_in (id bigint primary key, name text, power bigint, town_center smallint,
    last_active_at timestamptz, power_changed_at timestamptz, kingdom_id integer) on commit drop;
  truncate pg_temp.roster_in;
  insert into pg_temp.roster_in
  select distinct on (m.id) m.id, m.name, m.power, m.town_center, m.last_active_at, m.power_changed_at, m.kingdom_id
  from jsonb_to_recordset(p_members) m(id bigint, name text, power bigint, town_center smallint,
    last_active_at timestamptz, power_changed_at timestamptz, kingdom_id integer)
  where m.id > 0 and m.name <> '' and m.kingdom_id = p_kingdom;
  get diagnostics v_count = row_count;
  if p_expected is null or p_expected < 1 or v_count < p_expected then
    raise exception 'incomplete_roster % of %', v_count, p_expected using errcode = '22023';
  end if;

  insert into public.player_history (player_id, kingdom_id, field, old_value, new_value, observed_at)
  select p.id, p_kingdom, c.field, c.old_value, c.new_value, p_observed_at
  from pg_temp.roster_in r join public.players p on p.id = r.id and p.observed_at < p_observed_at
  cross join lateral (values ('name', p.name, r.name), ('alliance', p.alliance_tag, p_tag),
    ('kingdom', p.kingdom_id::text, p_kingdom::text)) c(field, old_value, new_value)
  where c.old_value is distinct from c.new_value;

  insert into public.players as p (id, kingdom_id, name, power, alliance_tag, town_center, last_active_at, power_changed_at, observed_at)
  select r.id, p_kingdom, r.name, r.power, p_tag, r.town_center, r.last_active_at, r.power_changed_at, p_observed_at
  from pg_temp.roster_in r
  on conflict (id) do update set
    kingdom_id = excluded.kingdom_id, name = excluded.name, alliance_tag = excluded.alliance_tag,
    power = coalesce(excluded.power, p.power), town_center = coalesce(excluded.town_center, p.town_center),
    last_active_at = greatest(p.last_active_at, excluded.last_active_at),
    power_changed_at = case when excluded.power <> p.power then excluded.observed_at
      else greatest(p.power_changed_at, excluded.power_changed_at) end,
    observed_at = excluded.observed_at
  where p.observed_at < excluded.observed_at;

  -- Whoever is missing from a complete roster left the alliance. That says nothing about the kingdom.
  with gone as (
    update public.players p set alliance_tag = null, observed_at = p_observed_at
    where p.kingdom_id = p_kingdom and p.alliance_tag = p_tag and p.observed_at < p_observed_at
      and not exists (select 1 from pg_temp.roster_in r where r.id = p.id)
    returning p.id)
  insert into public.player_history (player_id, kingdom_id, field, old_value, new_value, observed_at)
  select id, p_kingdom, 'alliance', p_tag, null, p_observed_at from gone;

  update public.roster_sources set last_attempt_at = now(), last_success_at = now(), last_error = null, member_count = v_count
  where kingdom_id = p_kingdom and tag = p_tag;
  return v_count;
end $$;

-- Function privileges: closed by default, then opened one by one ----------------

revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_super() to anon, authenticated;
grant execute on function private.can(integer, text, public.grant_level), private.sees_account(uuid),
  private.is_kingdom_admin(integer) to authenticated;
grant execute on function public.my_account(), public.create_account(integer, text, public.account_role, uuid, jsonb),
  public.create_account_link(uuid), public.update_account(uuid, public.account_role, uuid, boolean, jsonb),
  public.set_module(integer, text, boolean), public.set_languages(integer, text[]),
  public.save_alliance(integer, text, text, boolean, boolean), public.set_player_note(bigint, text) to authenticated;
grant execute on function public.link_inspect(text), public.link_claim(text), public.link_finish(text, uuid),
  public.due_rosters(integer, integer), public.save_roster_sources(integer, jsonb), public.roster_failed(integer, text, text),
  public.apply_roster(integer, text, timestamptz, integer, jsonb) to service_role;
-- New functions still open to PUBLIC by default: every later migration has to revoke that itself.
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- Kingdom 1129 ---------------------------------------------------------------

insert into public.kingdoms (id) values (1129);
insert into public.kingdom_modules (kingdom_id, module, enabled) select 1129, key, key = 'players' from public.modules;
insert into public.alliances (kingdom_id, tag, name) values
  (1129, 'BDB', 'BaadBleatz'), (1129, 'GER', 'GERandFriends'), (1129, 'PxL', 'PhoenixLegion'),
  (1129, 'MOG', 'WeMog'), (1129, 'SSS', 'SometimeSSmart');
insert into public.roster_sources (kingdom_id, tag, name) select kingdom_id, tag, name from public.alliances;
