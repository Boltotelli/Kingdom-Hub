-- Roster import: history, moves between alliances and bad answers. Everything is rolled back.
begin;
create function pg_temp.roster(p_tag text, p_minute int, p_members jsonb, p_expected int default null) returns int language sql as $$
  select public.apply_roster(1129, p_tag, '2026-12-27 12:00Z'::timestamptz + make_interval(mins => p_minute),
    coalesce(p_expected, jsonb_array_length(p_members)),
    (select jsonb_agg(m || '{"kingdom_id":1129}') from jsonb_array_elements(p_members) m))
$$;
create function pg_temp.tag(p_id bigint) returns text language sql as $$ select alliance_tag from public.players where id = p_id $$;
set local role service_role;
do $$ declare failed boolean := false; begin
  perform pg_temp.roster('PxL', 0, '[{"id":1,"name":"Anna","power":100},{"id":2,"name":"Ben","power":50}]');
  assert (select count(*) from public.players) = 2 and (select count(*) from public.player_history) = 0;
  update public.players set note = 'by hand' where id = 1;

  -- New name and power; the note stays.
  perform pg_temp.roster('PxL', 10, '[{"id":1,"name":"Anna II","power":120},{"id":2,"name":"Ben","power":50}]');
  assert (select (name, power, note) from public.players where id = 1) = ('Anna II'::text, 120::bigint, 'by hand'::text);
  assert (select power_changed_at from public.players where id = 1) = '2026-12-27 12:10Z';
  assert (select power_changed_at from public.players where id = 2) is null;
  assert (select array_agg(field) from public.player_history) = '{name}';

  -- A short answer changes nothing.
  begin perform pg_temp.roster('PxL', 20, '[{"id":1,"name":"Anna II"}]', 2);
  exception when others then failed := sqlerrm like 'incomplete_roster%'; end;
  assert failed and pg_temp.tag(2) = 'PxL';

  -- Missing from a complete roster: left the alliance, still in the kingdom.
  perform pg_temp.roster('PxL', 30, '[{"id":1,"name":"Anna II","power":120}]');
  assert pg_temp.tag(2) is null and (select kingdom_id from public.players where id = 2) = 1129;

  -- Joining pxl is a real move, because tags are case sensitive.
  perform pg_temp.roster('pxl', 40, '[{"id":1,"name":"Anna II","power":120}]');
  assert pg_temp.tag(1) = 'pxl';
  -- An older copy of the previous roster does not move the player back.
  perform pg_temp.roster('PxL', 35, '[{"id":1,"name":"Anna II","power":120}]');
  assert pg_temp.tag(1) = 'pxl' and (select power from public.players where id = 1) = 120;
  assert (select count(*) from public.player_history where player_id = 1 and field = 'alliance') = 1;

  -- NAP rosters come first, each only when due.
  assert (select array_agg(is_nap) from public.due_rosters(1129, 10)) = '{t,t,t,t}';
  perform public.save_roster_sources(1129, '[{"tag":"KMA","name":"Zero","power":9,"member_count":27}]');
  assert (select array_agg(tag) from (select tag from public.due_rosters(1129, 10) offset 4) t) = '{KMA}';
  perform public.roster_failed(1129, 'KMA', 'down');
  assert not exists (select 1 from public.due_rosters(1129, 10) where tag = 'KMA');
end $$;
rollback;
