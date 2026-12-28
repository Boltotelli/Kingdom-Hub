-- KvK ministers and the Flamedragon Tyrant: sign-ups without an account, plans, bans. Everything is rolled back.
begin;
select pg_temp.person('king', 'kingdom_admin', 1129, null), pg_temp.person('reader', 'member', 1129, 'BDB');
insert into public.module_grants select id, m, 'read' from public.accounts, unnest('{kvk_ministers,fdt}'::text[]) m where username = 'reader';
insert into public.players (id, kingdom_id, name, alliance_tag, town_center, observed_at) values
  (1, 1129, 'Anna', 'BDB', 70, now()), (2, 1129, 'Ben', 'BDB', 40, now()), (3, 1129, 'Cem', 'GER', 35, now()), (4, 1129, 'Dora', 'GER', 35, now());
update public.players set left_kingdom_at = now() where id = 4;
delete from public.kingdom_info;
insert into public.kvk_seasons (kingdom_id, starts_at) values (1129, date_trunc('day', now()) + interval '3 days');
select public.save_mystic_scores(1129, '[{"id":1,"score":3277},{"id":2,"score":null}]');
create function pg_temp.day1(p_player bigint, p_slots text, p_extra jsonb default '{}') returns void language sql as $$
  select public.save_kvk_signup(1129, p_player, jsonb_build_array(jsonb_build_object('day', 1, 'slots', p_slots::jsonb,
    'amounts', '{"truegold":100,"tempered":0,"speedups":12.5}'::jsonb || p_extra))) $$;
grant execute on function pg_temp.day1(bigint, text, jsonb) to anon, authenticated;

select pg_temp.act('anon');
select pg_temp.fails('select pg_temp.day1(1, ''[1]'')', 'not_allowed');
select pg_temp.fails('select public.survey_player(1129, 1)', 'not_allowed');
reset role; update public.kingdom_modules set enabled = true where kingdom_id = 1129;

select pg_temp.act('anon');
do $$ begin
  assert public.survey_player(1129, 1) ->> 'mystic_score' = '3277';
  assert jsonb_array_length(public.kvk_minister_round(1129) -> 'days') = 2;
  perform pg_temp.day1(1, '[3,2,2]'); perform pg_temp.day1(1, '[4,2,2]', '{"speed":92.5,"barracks":70}'); perform pg_temp.day1(2, '[2]'); perform pg_temp.day1(3, '[2]');
end $$;
select pg_temp.fails('select pg_temp.day1(4, ''[1]'')', 'player_not_here');
select pg_temp.fails('select pg_temp.day1(1, ''[48]'')', 'signup_invalid');
select pg_temp.fails('select pg_temp.day1(1, ''[1]'', ''{"x":1}'')', 'signup_invalid');
select pg_temp.fails('select pg_temp.day1(1, ''[1]'', ''{"truegold":"1"}'')', 'signup_invalid');
select pg_temp.fails('select pg_temp.day1(1, ''[1]'', ''{"truegold":-1}'')', 'signup_invalid');
select pg_temp.fails('select public.save_kvk_signup(1129, 1, ''[{"day":4,"slots":[1],"amounts":{}}]'')', 'signup_invalid');
select pg_temp.fails('select public.save_kvk_signup(1129, 1, ''[{"day":2,"slots":[1],"amounts":{"speedups":1,"dust":1}}]'')', 'signup_closed');
select pg_temp.fails('select * from public.kvk_minister_signups', 'permission denied');
select pg_temp.fails('select public.save_kvk_plan(1129, 1::smallint, ''[]'')', 'permission denied');

select pg_temp.act('reader');
do $$ begin assert (select slots from public.kvk_minister_signups where player_id = 1) = '{2,4}' and (select count(*) from public.kvk_minister_signups) = 3; end $$;
select pg_temp.fails('select public.save_kvk_plan(1129, 1::smallint, ''[]'')', 'not_allowed');

select pg_temp.act('king');
do $$ begin
  perform public.save_kvk_plan(1129, 1::smallint, '[{"slot":2,"player":1},{"slot":3,"player":2}]');
  perform public.save_kvk_plan(1129, 1::smallint, '[{"slot":2,"player":1},{"slot":5,"player":2},{"slot":6,"player":3}]');
  perform public.set_kvk_minister_days(1129, (select jsonb_agg(jsonb_build_object('day', d, 'closes_at', date_trunc('day', now()) + (d + 2) * interval '1 day' - interval '12 hours')) from unnest('{1,2,4}'::int[]) d));
  assert jsonb_array_length(public.kvk_minister_round(1129) -> 'days') = 3;
end $$;
select pg_temp.fails('select public.save_kvk_plan(1129, 1::smallint, ''[{"slot":2,"player":1},{"slot":3,"player":1}]'')', 'duplicate key');
select pg_temp.fails('select public.save_kvk_plan(1129, 1::smallint, ''[{"slot":2,"player":4}]'')', 'player_not_here');
select pg_temp.act('anon');
do $$ begin
  assert (select array_agg(player_name order by slot) from public.kvk_minister_slots) = '{Anna,Ben,Cem}';
  perform pg_temp.day1(2, '[]');
end $$;

-- Closed twelve hours before the day. Whoever may plan can still add somebody.
reset role; update public.kvk_seasons set starts_at = now() + interval '11 hours';
select pg_temp.act('anon'); select pg_temp.fails('select pg_temp.day1(1, ''[1]'')', 'signup_closed');
select pg_temp.act('king'); select pg_temp.day1(1, '[1]');
reset role;
do $$ begin
  update public.kvk_seasons set starts_at = now() - interval '7 days'; assert private.kvk_round(1129) = now() - interval '7 days';
  update public.kvk_seasons set starts_at = now() - interval '30 days'; assert private.kvk_round(1129) = now() + interval '26 days';
  update public.kvk_seasons set starts_at = date_trunc('day', now()) + interval '3 days';
end $$;

-- Admins move the closing time. The next round keeps the distance to the day.
select pg_temp.act('king');
do $$ declare s timestamptz := date_trunc('day', now()) + interval '3 days'; begin
  perform public.set_kvk_minister_days(1129, jsonb_build_array(jsonb_build_object('day', 1, 'closes_at', s + interval '2 hours')));
  assert public.kvk_minister_round(1129) -> 'days' = jsonb_build_array(jsonb_build_object('day', 1, 'closes_at', s + interval '2 hours'));
end $$;
select pg_temp.fails('select public.set_kvk_minister_days(1129, ''[]'')', 'days_missing');
select pg_temp.fails('select public.set_kvk_minister_days(1129, jsonb_build_array(jsonb_build_object(''day'', 1, ''closes_at'', now() + interval ''9 days'')))', 'closing_out_of_range');
select pg_temp.fails('select public.set_kvk_minister_days(1129, jsonb_build_array(jsonb_build_object(''day'', 1, ''closes_at'', now() - interval ''9 days'')))', 'closing_out_of_range');
select pg_temp.act('reader'); select pg_temp.fails('select public.set_kvk_minister_days(1129, ''[]'')', 'not_allowed');
reset role; update public.kvk_seasons set starts_at = now() - interval '1 hour';
select pg_temp.act('anon'); select pg_temp.day1(1, '[1]');
reset role; update public.kvk_seasons set starts_at = now() - interval '3 hours';
select pg_temp.act('anon'); select pg_temp.fails('select pg_temp.day1(1, ''[1]'')', 'signup_closed');
reset role; update public.kvk_seasons set starts_at = date_trunc('day', now()) + interval '3 days';

-- Flamedragon Tyrant
select pg_temp.act('king');
select public.save_fdt_event(1129, null, now() + interval '5 days', now() + interval '4 days');
select pg_temp.fails('select public.save_fdt_event(1129, null, now(), now() + interval ''1 day'')', 'closes_after_start');
create function pg_temp.event() returns bigint language sql security definer as $$ select max(id) from public.fdt_events $$;
create function pg_temp.join_fdt(p_player bigint, p_tier text default 'tg8_t11') returns void language sql as $$
  select public.save_fdt_signup(pg_temp.event(), p_player, jsonb_build_object('infantry', p_tier, 'cavalry', 'tg8_t10', 'archers', 't10', 'availability', 'full', 'voice', true)) $$;
grant execute on function pg_temp.event(), pg_temp.join_fdt(bigint, text) to anon, authenticated;
select pg_temp.act('anon');
do $$ begin perform pg_temp.join_fdt(1); perform pg_temp.join_fdt(1, 'tg7_t11'); perform pg_temp.join_fdt(2); perform pg_temp.join_fdt(3); end $$;
select pg_temp.fails('select pg_temp.join_fdt(1, ''t12'')', 'violates check');
select pg_temp.fails('select pg_temp.join_fdt(4)', 'player_not_here');
select pg_temp.fails('select * from public.fdt_signups', 'permission denied');
select pg_temp.fails('select * from public.fdt_plans', 'permission denied');
select pg_temp.act('reader');
do $$ begin assert (select infantry || mystic_score from public.fdt_signups where player_id = 1) = 'tg7_t113277'; end $$;
select pg_temp.fails('select public.save_fdt_plan(pg_temp.event(), ''{}'', 0)', 'not_allowed');
select pg_temp.act('king');
select pg_temp.fails('select public.publish_fdt_plan(pg_temp.event(), true)', 'plan_empty');
select pg_temp.fails('select public.save_fdt_event(1129, pg_temp.event(), null, null)', 'event_has_signups');
do $$ declare v jsonb := '{"notes":"x","players":{"1":{"legion":1,"role":"palace"},"2":{"legion":1,"role":"joiner","lead":1},"99":{"legion":2}}}'; begin
  assert public.save_fdt_plan(pg_temp.event(), v, 0) = 1 and public.save_fdt_plan(pg_temp.event(), v, 1) = 2;
  perform pg_temp.fails('select public.save_fdt_plan(pg_temp.event(), ''{}'', 1)', 'plan_changed');
  perform pg_temp.fails('select public.save_fdt_plan(pg_temp.event(), ''{}'', 0)', 'plan_changed');
  perform public.publish_fdt_plan(pg_temp.event(), true);
end $$;
select pg_temp.act('anon');
do $$ declare v jsonb := (select published from public.fdt_events); begin
  assert v #>> '{players,1,name}' = 'Anna' and v #>> '{players,2,lead}' = '1' and not v -> 'players' ? '99';
end $$;

-- Bans close the way in and take people out.
select pg_temp.act('king');
select public.save_penalty(1129, null, jsonb_build_object('kind', 'nap_exclusion', 'alliance_tag', 'BDB', 'reason', 'x', 'decided_by', 'NAP', 'starts_at', now()));
do $$ begin
  assert (select array_agg(player_name) from public.kvk_minister_slots) = '{Cem}';
  assert (select array_agg(player_name) from public.kvk_minister_signups) = '{Cem}' and (select array_agg(player_name) from public.fdt_signups) = '{Cem}';
  assert (select published -> 'players' from public.fdt_events) = '{}';
end $$;
select pg_temp.act('anon');
select pg_temp.fails('select pg_temp.join_fdt(1)', 'player_banned');
select pg_temp.fails('select pg_temp.day1(1, ''[1]'')', 'player_banned');
rollback;
