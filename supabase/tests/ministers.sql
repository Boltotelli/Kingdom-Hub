-- Event ministers. Everything is rolled back.
begin;
select pg_temp.person('king', 'kingdom_admin', 1129, null), pg_temp.person('bdb', 'member', 1129, 'BDB');
insert into public.module_grants select id, 'event_ministers', 'write' from public.accounts where username = 'bdb';
create function pg_temp.id(p_tag text) returns uuid language sql security definer as $$ select id from public.alliances where tag = p_tag and kingdom_id = 1129 $$;
grant execute on function pg_temp.id(text) to anon, authenticated;
insert into public.players (id, kingdom_id, name, alliance_tag, observed_at) values
  (1, 1129, 'Anna', 'BDB', now()), (2, 1129, 'Ben', 'BDB', now()), (3, 1129, 'Cem', 'GER', now()), (4, 1129, 'Dora', 'GER', now());
update public.players set left_kingdom_at = now() where id = 4;
insert into public.event_series (kingdom_id, alliance_id, kind, slot, starts_at, duration_minutes, every_days)
  select 1129, pg_temp.id(x), 'bear_trap', 1, date_trunc('hour', now()) + interval '1 day', 30, 2 from unnest('{BDB,GER}'::text[]) x;
create function pg_temp.put(p_tag text, p_player bigint, p_shift interval default '0') returns void language sql as $$
  select public.save_minister(1129, pg_temp.id(p_tag), 'bear_trap', 1, date_trunc('hour', now()) + interval '1 day' + p_shift, 'marshal', p_player) $$;
grant execute on function pg_temp.put(text, bigint, interval) to anon, authenticated;

select pg_temp.act('king');
select pg_temp.fails('select pg_temp.put(''BDB'', 1)', 'not_allowed');
reset role; update public.kingdom_modules set enabled = true where kingdom_id = 1129;

select pg_temp.act('bdb');
do $$ begin
  assert (select array_agg(id) from public.find_players(1129, 'event_ministers', 'nna')) = '{1}';
  assert not exists (select 1 from public.find_players(1129, 'players', 'Anna'));
  perform pg_temp.put('BDB', 1); perform pg_temp.put('BDB', 2); perform pg_temp.put('BDB', 1, '2 days');
  assert (select array_agg(player_name order by occurrence) from public.event_ministers) = '{Ben,Anna}';
  perform pg_temp.put('BDB', null, '2 days');
  assert (select count(*) from public.event_ministers) = 1;
end $$;
select pg_temp.fails('select pg_temp.put(''GER'', 3)', 'not_allowed');
select pg_temp.fails('select pg_temp.put(''BDB'', 1, ''1 day'')', 'event_not_found');
select pg_temp.fails('select pg_temp.put(''BDB'', 4)', 'player_not_here');
select pg_temp.fails('select public.save_minister_booking(1129, 1, null)', 'not_allowed');

-- A ban closes the way in, and takes people out who are already planned.
select pg_temp.act('king');
do $$ declare v jsonb := jsonb_build_object('role', 'marshal', 'title', 'Special', 'player_id', 3, 'starts_at', now() + interval '1 hour', 'ends_at', now() + interval '3 hours'); begin
  perform public.save_minister_booking(1129, null, v);
  perform pg_temp.fails(format('select public.save_minister_booking(1129, null, %L)', v || jsonb_build_object('starts_at', now() + interval '2 hours')), 'minister_booked');
  perform public.save_minister_booking(1129, null, v || '{"role":"interior"}');
  perform public.save_penalty(1129, null, jsonb_build_object('kind', 'minister_ban', 'alliance_tag', 'BDB', 'reason', 'x', 'decided_by', 'NAP', 'starts_at', now()));
  assert not exists (select 1 from public.event_ministers) and (select count(*) from public.minister_bookings) = 2;
end $$;
select pg_temp.fails('select pg_temp.put(''BDB'', 1)', 'player_banned');
select pg_temp.act('anon');
do $$ begin assert (select count(*) from public.minister_bookings) = 2; end $$;
select pg_temp.fails('select public.find_players(1129, ''event_ministers'', ''Anna'')', 'permission denied');
rollback;
