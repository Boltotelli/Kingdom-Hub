-- Players can only leave the kingdom while a transfer window is open. In that time the import asks for their kingdom.

create table public.transfer_windows (
  source_id text primary key,
  starts_at timestamptz not null,
  invites_at timestamptz,
  opens_at timestamptz,
  ends_at timestamptz not null check (ends_at > starts_at),
  observed_at timestamptz not null default now()
);
alter table public.transfer_windows enable row level security;
revoke all on public.transfer_windows from anon, authenticated;
grant select on public.transfer_windows to anon, authenticated;
grant all on public.transfer_windows to service_role;
create policy read_all on public.transfer_windows for select to anon, authenticated using (true);

alter table public.players
  add column moved_to integer, -- Only set while left_kingdom_at is set. Empty if somebody marked it by hand.
  add column transfer_checked_at timestamptz;

create function public.save_transfer_window(p_window jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.transfer_windows (source_id, starts_at, invites_at, opens_at, ends_at)
  select w.source_id, w.starts_at, w.invites_at, w.opens_at, w.ends_at
  from jsonb_to_record(p_window) w(source_id text, starts_at timestamptz, invites_at timestamptz, opens_at timestamptz, ends_at timestamptz)
  on conflict (source_id) do update set starts_at = excluded.starts_at, invites_at = excluded.invites_at,
    opens_at = excluded.opens_at, ends_at = excluded.ends_at, observed_at = now()
$$;

-- Whoever is in a fresh roster is still here. Everybody else is asked for once a day, until three days after the window,
-- because the source learns about a move with some delay.
create function public.due_transfer_checks(p_kingdom integer, p_limit integer) returns setof bigint
language sql stable security definer set search_path = '' as $$
  select p.id from public.players p
  where p.kingdom_id = p_kingdom and p.left_kingdom_at is null
    and (p.alliance_tag is null or p.observed_at < now() - interval '3 days')
    and (p.transfer_checked_at is null or p.transfer_checked_at < now() - interval '1 day')
    and exists (select 1 from public.transfer_windows w where now() between w.starts_at and w.ends_at + interval '3 days')
  order by p.transfer_checked_at nulls first, p.alliance_tag is not null, p.power desc nulls last, p.id limit p_limit
$$;

-- An answer without a kingdom is no evidence. One that is still being looked up is asked for again after an hour.
create function public.save_transfer_checks(p_kingdom integer, p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_moved integer;
begin
  create temp table if not exists checks_in (id bigint primary key, kingdom_id integer, observed_at timestamptz, pending boolean) on commit drop;
  truncate pg_temp.checks_in;
  insert into pg_temp.checks_in select r.id, r.kingdom_id, r.observed_at, coalesce(r.pending, false)
  from jsonb_to_recordset(p_rows) r(id bigint, kingdom_id integer, observed_at timestamptz, pending boolean);

  update public.players p set transfer_checked_at = now() - case when c.pending then interval '23 hours' else interval '0' end
  from pg_temp.checks_in c where p.id = c.id and p.kingdom_id = p_kingdom;

  -- A profile older than our last roster may still show the kingdom somebody came from.
  with moved as (
    update public.players p set left_kingdom_at = now(), moved_to = c.kingdom_id
    from pg_temp.checks_in c
    where p.id = c.id and p.kingdom_id = p_kingdom and p.left_kingdom_at is null
      and c.kingdom_id > 0 and c.kingdom_id <> p_kingdom and (c.observed_at is null or c.observed_at > p.observed_at)
    returning p.id, p.moved_to)
  insert into public.player_history (player_id, kingdom_id, field, old_value, new_value, observed_at)
  select id, p_kingdom, 'kingdom', p_kingdom::text, moved_to::text, now() from moved;
  get diagnostics v_moved = row_count;
  return v_moved;
end $$;

create or replace function private.player_returned() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.left_kingdom_at is not null and new.alliance_tag is not null and new.observed_at > old.left_kingdom_at then
    new.left_kingdom_at := null;
    new.moved_to := null;
    insert into public.player_history (player_id, kingdom_id, field, old_value, new_value, observed_at)
    values (new.id, new.kingdom_id, 'kingdom', old.moved_to::text, new.kingdom_id::text, new.observed_at);
  end if;
  return new;
end $$;

create or replace function public.set_player_left(p_player bigint, p_left boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.players;
begin
  select * into t from public.players where id = p_player for update;
  perform private.require(private.can(t.kingdom_id, 'players', 'write') or private.can(t.kingdom_id, 'bans', 'write'));
  if (t.left_kingdom_at is not null) = p_left then return; end if;
  -- Marking somebody as returned also counts as a check, so an outdated profile does not undo it at once.
  update public.players set left_kingdom_at = case when p_left then now() end, moved_to = null,
    transfer_checked_at = case when p_left then transfer_checked_at else now() end,
    alliance_tag = case when not p_left then alliance_tag end where id = p_player;
  insert into public.player_history (player_id, kingdom_id, field, old_value, new_value, observed_at)
  values (p_player, t.kingdom_id, 'kingdom', case when p_left then t.kingdom_id::text else t.moved_to::text end,
    case when not p_left then t.kingdom_id::text end, now());
end $$;

revoke execute on function public.save_transfer_window(jsonb), public.due_transfer_checks(integer, integer),
  public.save_transfer_checks(integer, jsonb) from public, anon, authenticated;
grant execute on function public.save_transfer_window(jsonb), public.due_transfer_checks(integer, integer),
  public.save_transfer_checks(integer, jsonb) to service_role;
