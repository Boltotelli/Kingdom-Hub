-- Laws, bans and calendar. Everything is rolled back.
begin;
insert into public.kingdoms (id) values (1044);
insert into public.kingdom_modules select 1044, key, true from public.modules;
insert into public.players (id, kingdom_id, name, alliance_tag, observed_at) values (1, 1129, 'Anna', 'BDB', now() - interval '1 hour');
select pg_temp.person('root', 'super_admin', null, null), pg_temp.person('king', 'kingdom_admin', 1129, null),
  pg_temp.person('bdb', 'member', 1129, 'BDB'), pg_temp.person('ger', 'member', 1129, 'GER'),
  pg_temp.person('free', 'member', 1129, null), pg_temp.person('other-king', 'kingdom_admin', 1044, null);
insert into public.module_grants select id, m, 'write' from public.accounts, unnest('{calendar,laws,bans}'::text[]) m where username = 'bdb';
insert into public.module_grants select id, 'calendar', 'write' from public.accounts where username = 'free';
insert into public.module_grants select id, m, 'read' from public.accounts, unnest('{calendar,laws}'::text[]) m where username = 'ger';

-- Closed while the modules are off, also for direct calls.
select pg_temp.act('king');
select pg_temp.fails('select public.publish_laws(1129)', 'not_allowed');
do $$ begin assert public.list_penalties(1129) = '[]'; end $$;
reset role; update public.kingdom_modules set enabled = true where kingdom_id = 1129;

-- Laws: drafts are private, publishing is deliberate, old versions stay.
select pg_temp.act('anon');
select pg_temp.fails('select 1 from public.law_drafts', 'permission denied');
do $$ begin assert (select count(*) from public.law_versions) = 0; end $$;
select pg_temp.act('ger');
do $$ begin assert (select count(*) from public.law_drafts) = 12; end $$;
select pg_temp.fails('select public.publish_laws(1129)', 'not_allowed');
select pg_temp.act('other-king');
do $$ begin assert (select count(*) from public.law_drafts) = 0; end $$;
select pg_temp.fails('select public.save_law_draft(1044, 1, 1, ''x'')', 'not_allowed');
select pg_temp.act('bdb');
do $$ declare v_law bigint; v_new bigint; begin
  assert public.publish_laws(1129) = 12;
  select law_id into v_law from public.law_versions where number = 10;
  perform public.save_law_draft(1129, v_law, 10, 'Appointments follow the plan.');
  v_new := public.save_law_draft(1129, null, 10, 'Same number');
  assert (select text from public.law_versions where number = 10) like 'Kingdom appointments%';
  perform pg_temp.fails('select public.publish_laws(1129)', 'law_number_taken');
  assert (select count(*) from public.law_versions where valid_to is null) = 12, 'failed publishing changed something';
  perform public.discard_law_draft(v_new);
  perform public.save_law_draft(1129, (select law_id from public.law_versions where number = 5), 5, 'Outposts open for battle', true);
  assert public.publish_laws(1129) = 2;
  assert (select count(*) from public.law_versions where valid_to is null) = 11;
  assert (select array_agg(version order by version) from public.law_versions where law_id = v_law) = '{1,2}';
end $$;
select pg_temp.act('anon');
do $$ begin assert (select count(*) from public.law_versions) = 13; end $$;

-- Bans.
select pg_temp.act('ger');
select pg_temp.fails('select public.save_penalty(1129, null, ''{}'')', 'not_allowed');
do $$ begin assert (select count(*) from public.incidents) = 0; end $$;
select pg_temp.act('bdb');
select pg_temp.fails('select public.save_penalty(1044, null, ''{}'')', 'not_allowed');
select pg_temp.fails('select public.save_incident(1129, null, ''{"kind":"warning","player_id":99,"happened_at":"2026-12-01","description":"x"}'')', 'player_unknown');
do $$ declare v_incident bigint; v_ban bigint; v jsonb; v_file text := '1129/00000000-0000-0000-0000-000000000001.jpg';
  v_laws jsonb := (select jsonb_agg(law_id) from public.law_versions where number in (1, 2)); begin
  v_incident := public.save_incident(1129, null, jsonb_build_object('kind', 'violation', 'player_id', 1, 'happened_at', now(), 'description', 'Rally', 'laws', v_laws));
  v_ban := public.save_penalty(1129, null, jsonb_build_object('kind', 'nap_exclusion', 'player_id', 1, 'reason', 'Rally on a NAP city',
    'decided_by', 'NAP', 'starts_at', now() - interval '1 minute', 'ends_at', now() + interval '1 day', 'internal_note', 'secret', 'laws', v_laws, 'incidents', jsonb_build_array(v_incident)));
  perform public.save_penalty(1129, null, jsonb_build_object('kind', 'event_exclusion', 'alliance_tag', 'xyz', 'reason', 'Old', 'decided_by', 'NAP',
    'starts_at', '2026-01-01', 'ends_at', '2026-02-01'));
  insert into storage.objects (bucket_id, name) values ('evidence', v_file);
  perform pg_temp.fails('insert into storage.objects (bucket_id, name) values (''evidence'', ''1044/00000000-0000-0000-0000-000000000001.jpg'')', 'row-level security');
  perform public.save_evidence(v_ban, v_file, 'Report', false);

  -- A visitor sees the ban, but no note, no violation and no unreleased file.
  perform pg_temp.act('anon');
  v := public.list_penalties(1129);
  assert jsonb_array_length(v) = 2 and v->0->>'status' = 'active' and v->1->>'status' = 'expired' and jsonb_array_length(v->0->'laws') = 2;
  assert v::text not like '%secret%' and v->0->'evidence' = '[]' and v->0->'incidents' = 'null' and v->1->>'alliance_tag' = 'xyz';
  assert (select count(*) from storage.objects) = 0;
  perform pg_temp.fails('select 1 from public.penalties', 'permission denied');
  perform pg_temp.fails('select 1 from public.incidents', 'permission denied');
  perform pg_temp.act('other-king');
  assert public.list_penalties(1129)::text not like '%secret%' and (select count(*) from public.incidents) = 0;
  perform pg_temp.fails(format('select public.lift_penalty(%s, ''x'')', v_ban), 'not_allowed');
  perform pg_temp.act('bdb');
  assert public.list_penalties(1129)->0->>'internal_note' = 'secret';
  perform public.save_evidence(v_ban, v_file, 'Report', true);
  perform pg_temp.act('anon');
  assert (select count(*) from storage.objects) = 1 and jsonb_array_length(public.list_penalties(1129)->0->'evidence') = 1;

  -- The ban follows the ID, rests after leaving and is back when the player is.
  perform pg_temp.act('bdb');
  perform public.set_player_left(1, true);
  assert public.list_penalties(1129)->0->>'status' = 'resting';
  reset role;
  perform public.apply_roster(1129, 'GER', now() - interval '1 minute', 1, '[{"id":1,"name":"Anna II","kingdom_id":1129}]');
  assert public.list_penalties(1129)->0->>'status' = 'resting', 'an older roster is no return';
  perform public.apply_roster(1129, 'GER', now() + interval '1 minute', 1, '[{"id":1,"name":"Anna II","kingdom_id":1129}]');
  v := public.list_penalties(1129)->0;
  assert v->>'status' = 'active' and v->>'player_name' = 'Anna' and v->>'current_alliance' = 'GER' and v->>'alliance_tag' = 'BDB';
  perform pg_temp.act('bdb');
  perform public.lift_penalty(v_ban, 'Settled');
  assert public.list_penalties(1129)->0->>'status' = 'lifted';
end $$;

-- Calendar.
do $$ declare bdb uuid := (select id from public.alliances where tag = 'BDB'); ger uuid := (select id from public.alliances where tag = 'GER');
  t timestamptz := date_trunc('hour', now()); v_bear jsonb; v_id bigint; v_new bigint; begin
  v_bear := jsonb_build_object('alliance_id', bdb, 'kind', 'bear_trap', 'slot', 3, 'starts_at', t + interval '1 day', 'duration_minutes', 30, 'every_days', 2);
  perform pg_temp.act('ger');
  perform pg_temp.fails(format('select public.save_event(1129, null, %L)', v_bear), 'not_allowed');
  perform pg_temp.act('bdb');
  perform pg_temp.fails(format('select public.save_event(1129, null, %L)', v_bear || jsonb_build_object('alliance_id', ger)), 'not_allowed');
  perform pg_temp.fails('select public.save_event(1129, null, ''{"kind":"other","title":"x","starts_at":"2027-01-01","duration_minutes":60}'')', 'not_allowed');
  perform pg_temp.fails(format('select public.save_event(1129, null, %L)', v_bear || '{"kind":"swordland"}'), 'event_series');
  v_id := public.save_event(1129, null, v_bear);
  perform public.change_occurrence(v_id, t + interval '3 days', t + interval '3 days 1 hour', false);
  perform public.change_occurrence(v_id, t + interval '5 days', null, true);
  perform pg_temp.fails(format('select public.change_occurrence(%s, %L, null, true)', v_id, t + interval '2 days'), 'event_in_past');
  perform pg_temp.act('free');
  perform public.save_event(1129, null, '{"kind":"other","title":"Officer Project","starts_at":"2027-01-01","duration_minutes":60}');
  perform pg_temp.fails(format('select public.end_event(%s)', v_id), 'not_allowed');
  perform pg_temp.act('anon');
  assert (select count(*) from public.event_series) = 2 and (select count(*) from public.event_exceptions) = 2;

  -- Pretend it has been running for ten days, then change the length: the past keeps the old one.
  reset role;
  update public.event_series set starts_at = starts_at - interval '10 days' where id = v_id;
  perform pg_temp.act('bdb');
  v_new := public.save_event(1129, v_id, v_bear || jsonb_build_object('duration_minutes', 45, 'starts_at', t - interval '9 days'));
  assert v_new <> v_id;
  assert (select (duration_minutes, ends_at) from public.event_series where id = v_id) = (30, now());
  assert (select starts_at from public.event_series where id = v_new) = t + interval '1 day';
  assert (select count(*) from public.event_exceptions where series_id = v_new) = 2;
  perform pg_temp.fails(format('select public.save_event(1129, %s, %L)', v_id, v_bear), 'event_in_past');
  -- A new rhythm drops single changes that no longer fit.
  perform public.save_event(1129, v_new, v_bear || '{"every_days":3}');
  assert (select count(*) from public.event_exceptions where series_id = v_new) = 0;
  perform public.end_event(v_new);
  assert not exists (select 1 from public.event_series where id = v_new);
end $$;

-- Source data: moved events disappear, past ones stay.
set local role service_role;
do $$ begin
  perform public.save_kingdom_info(1129, '{"king_name":"A"}', jsonb_build_array(
    jsonb_build_object('source_id', 1, 'name', 'Old', 'starts_at', '2026-01-01', 'ends_at', '2026-01-02'),
    jsonb_build_object('source_id', 2, 'name', 'New', 'starts_at', '2099-01-01', 'ends_at', '2099-01-02')));
  perform public.save_kingdom_info(1129, '{"king_name":"B"}', '[]');
  assert (select array_agg(name) from public.kingdom_events) = '{Old}' and (select king_name from public.kingdom_info) = 'B';
end $$;
select pg_temp.act('bdb');
select pg_temp.fails('select public.save_kingdom_page(1129, ''x'', null)', 'not_allowed');
select pg_temp.act('king');
select pg_temp.fails('select public.save_kingdom_page(1129, ''x'', ''javascript:alert(1)'')', 'kingdoms_discord_url_check');
do $$ begin perform public.save_kingdom_page(1129, 'Hi', 'https://discord.gg/abc'); end $$;
rollback;
