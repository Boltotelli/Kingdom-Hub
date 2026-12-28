-- Castle, KvK ranking and buildings. Everything is rolled back.
begin;
insert into public.kingdoms (id) values (1044);
select pg_temp.person('root', 'super_admin', null, null), pg_temp.person('king', 'kingdom_admin', 1129, null),
  pg_temp.person('bdb', 'member', 1129, 'BDB'), pg_temp.person('other-king', 'kingdom_admin', 1044, null);
create function pg_temp.id(p_tag text) returns uuid language sql security definer as $$ select id from public.alliances where tag = p_tag and kingdom_id = 1129 $$;
grant execute on function pg_temp.id(text) to anon, authenticated;

select pg_temp.act('king');
select pg_temp.fails('select public.save_reign(1129, null, ''{"kind":"king","starts_at":"2026-12-19"}'')', 'not_allowed');
reset role; update public.kingdom_modules set enabled = true where kingdom_id = 1129;

-- Reigns: history is confirmed at once, later ones wait, dismissed ones do not come back.
set local role service_role;
do $$ declare v jsonb := '[{"kind":"king","alliance_tag":"BDB","holder_name":"A","starts_at":"2026-12-19T14:32:22Z"}]'; begin
  update public.castle_members set joined_at = '2026-12-01';
  perform public.save_reigns(1129, v); perform public.save_reigns(1129, v);
  assert (select array_agg(status::text) from public.reigns) = '{proposed}';
  perform public.save_reigns(1129, '[{"kind":"supreme_king","holder_name":"B","starts_at":"2026-10-10T15:25:51Z"}]');
  assert (select status from public.reigns where holder_name = 'B') = 'confirmed';
end $$;
select pg_temp.act('bdb');
select pg_temp.fails('select public.dismiss_reign(1)', 'not_allowed');
select pg_temp.act('king');
do $$ declare v_id bigint; begin
  select id into v_id from public.reigns where holder_name = 'A';
  perform public.save_reign(1129, v_id, '{"kind":"king","alliance_tag":"SSS","holder_name":"A","starts_at":"2026-12-19T15:00:00Z"}');
  assert (select (alliance_tag, status::text) from public.reigns where id = v_id) = ('SSS'::text, 'confirmed'::text);
  perform public.dismiss_reign(v_id);
  assert not exists (select 1 from public.reigns where id = v_id);
end $$;
select pg_temp.fails('select public.save_reign(1129, null, ''{"kind":"king","starts_at":"2099-01-01"}'')', 'reign_in_future');
select pg_temp.fails(format('select public.set_castle_member(%L, false, now())', pg_temp.id('BDB')), 'not_allowed');
set local role service_role;
do $$ begin
  perform public.save_reigns(1129, '[{"kind":"king","alliance_tag":"BDB","holder_name":"A","starts_at":"2026-12-19T14:32:22Z"}]');
  assert (select count(*) from public.reigns where holder_name = 'A') = 1;
end $$;
select pg_temp.act('root');
do $$ begin
  perform public.set_castle_member(pg_temp.id('BDB'), false, '2027-02-01');
  perform public.set_castle_member(pg_temp.id('BDB'), true, '2027-03-01');
  perform public.set_castle_member(pg_temp.id('BDB'), false, '2027-02-20');
  assert (select array_agg(left_at) from public.castle_members where alliance_id = pg_temp.id('BDB')) = array['2027-02-01'::timestamptz];
  perform public.save_castle_plan(1129, now() + interval '3 days', pg_temp.id('GER'), 'Swap');
  perform public.save_castle_plan(1129, now() + interval '3 days', pg_temp.id('PxL'), null);
  assert (select array_agg(alliance_id) from public.castle_plans) = array[pg_temp.id('PxL')];
  perform public.save_castle_plan(1129, now() + interval '3 days', null, null);
  assert not exists (select 1 from public.castle_plans);
end $$;

-- Ranking: the base values stay as they were when the preparation began.
set local role service_role;
do $$ declare t timestamptz := date_trunc('hour', now()) - interval '2 hours'; begin
  perform public.save_kingdom_info(1129, jsonb_build_object('kvk_prep_start', t, 'kvk_opponent', 1304), '[]');
  perform public.save_roster_sources(1129, '[{"tag":"BDB","name":"B","power":1000,"member_count":10}]');
  perform public.start_kvk_season(1129);
  perform public.save_roster_sources(1129, '[{"tag":"BDB","name":"B","power":2000,"member_count":20}]');
  perform public.start_kvk_season(1129);
  perform public.save_kvk_points(1129, jsonb_build_object('starts_at', t, 'opponent', 1304), '[{"tag":"BDB","points":50,"days":[50,null]},{"tag":"xyz","name":"X","points":5,"days":[]}]');
  assert (select (base_power, base_members, points, days) from public.kvk_results where tag = 'BDB') = (1000::bigint, 10, 50::bigint, '{50,null}'::bigint[]);
  assert (select base_power is null and name = 'X' from public.kvk_results where tag = 'xyz');
end $$;
select pg_temp.act('king');
do $$ begin
  perform public.save_kvk_base(1129, (select starts_at from public.kvk_seasons), 'xyz', 7, 1);
  assert (select base_power from public.kvk_results where tag = 'xyz') = 7;
end $$;
select pg_temp.fails('select public.save_kvk_points(1129, ''{}'', ''[]'')', 'permission denied');

-- Opponent: one snapshot per KvK, written by the import only.
select pg_temp.fails('select public.save_kvk_opponent(1129, now(), ''{"kingdom_id":1}'')', 'permission denied');
set local role service_role;
do $$ begin
  perform public.save_kvk_opponent(1129, '2026-12-28', '{"kingdom_id":1304,"players":[]}');
  perform public.save_kvk_opponent(1129, '2026-12-28', '{"kingdom_id":1304,"players":[1]}');
  assert (select array_agg(data -> 'players') from public.kvk_opponents) = array['[1]'::jsonb];
end $$;
select pg_temp.act('king');

-- Buildings: one owner each, open ones may have several, unchanged ones keep their date.
do $$ declare v_s bigint; v_f bigint; begin
  perform public.save_building(1129, null, '{"kind":"sanctuary","number":1,"open":false}');
  perform public.save_building(1129, null, '{"kind":"fortress","number":2,"open":true}');
  select id into v_s from public.buildings where kind = 'sanctuary';
  select id into v_f from public.buildings where kind = 'fortress';
  perform pg_temp.fails('select public.save_building(1129, null, ''{"kind":"fortress","number":2,"open":true}'')', 'building_exists');
  perform pg_temp.fails(format('select public.assign_buildings(1129, %L)', jsonb_build_array(jsonb_build_object('building_id', v_s, 'alliances',
    jsonb_build_array(pg_temp.id('BDB'), pg_temp.id('GER'))))), 'one_alliance_only');
  perform public.assign_buildings(1129, jsonb_build_array(jsonb_build_object('building_id', v_s, 'alliances', jsonb_build_array(pg_temp.id('BDB'))),
    jsonb_build_object('building_id', v_f, 'alliances', jsonb_build_array(pg_temp.id('BDB'), pg_temp.id('GER')))));
  perform public.assign_buildings(1129, jsonb_build_array(jsonb_build_object('building_id', v_f, 'alliances', jsonb_build_array(pg_temp.id('GER')))));
  assert (select count(*) from public.allocations where valid_to is null) = 2 and (select count(*) from public.allocations) = 3;
end $$;
select pg_temp.act('other-king');
select pg_temp.fails('select public.assign_buildings(1129, ''[]'')', 'not_allowed');
select pg_temp.act('anon');
do $$ begin assert (select count(*) from public.allocations) = 3 and (select count(*) from public.kvk_results) = 6 and (select count(*) from public.kvk_opponents) = 1; end $$;
select pg_temp.fails('select public.dismiss_reign(1)', 'permission denied');
reset role; update public.kingdom_modules set enabled = false where kingdom_id = 1129;
select pg_temp.act('anon');
do $$ begin assert not exists (select 1 from public.allocations) and not exists (select 1 from public.reigns) and not exists (select 1 from public.kvk_results) and not exists (select 1 from public.kvk_opponents); end $$;
rollback;
