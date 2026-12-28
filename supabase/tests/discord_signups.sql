-- Sign-ups on Discord and the minister times for the alliances. Everything is rolled back.
begin;
select pg_temp.person('root', 'super_admin', null, null), pg_temp.person('king', 'kingdom_admin', 1129, null);
update public.kingdom_modules set enabled = module in ('kvk_ministers', 'fdt') where kingdom_id = 1129;
insert into public.players (id, kingdom_id, name, alliance_tag, town_center, observed_at) values (1, 1129, 'Anna', 'BDB', 70, now()), (2, 1129, 'Ben', 'GER', 40, now());
delete from public.kingdom_info;
insert into public.kvk_seasons (kingdom_id, starts_at) values (1129, date_trunc('day', now(), 'UTC') + interval '3 days');
create function pg_temp.rows(p_topic text) returns setof public.discord_messages language sql security definer as $$
  select * from public.discord_messages where topic::text = p_topic order by id $$;
create function pg_temp.bdb() returns uuid language sql security definer as $$ select id from public.alliances where tag = 'BDB' $$;
create function pg_temp.done() returns void language sql security definer as $$
  select public.finish_discord_message(id, target, '9' || id, null) from public.claim_discord_messages(1129) $$;

select pg_temp.act('king');
select pg_temp.fails('select public.save_discord_alliance(pg_temp.bdb(), ''12345678901234567'', true)', 'not_allowed');
select pg_temp.fails('select public.discord_signup(''kvk_signup'', 1129, ''x'', ''12345678901234567'', 1)', 'permission denied');
select pg_temp.fails('select 1 from public.discord_answers', 'permission denied');
select pg_temp.act('root');
select pg_temp.fails('select public.save_discord_channel(1129, ''kvk_result'', ''12345678901234567'', true)', 'not_allowed');
select public.save_discord_channel(1129, 'kvk_signup', '12345678901234567', true), public.save_discord_channel(1129, 'fdt_signup', '12345678901234567', true);
select public.save_discord_alliance(pg_temp.bdb(), '32345678901234567', true);

-- One message for each round and each Tyrant, and a change when a day closes.
reset role;
do $$ declare k text := to_char((date_trunc('day', now(), 'UTC') + interval '3 days') at time zone 'UTC', 'YYYY-MM-DD'); s jsonb; j record; begin
  assert private.prepare_discord(1129) and private.prepare_discord(1129);
  assert (select array_agg(key) from pg_temp.rows('kvk_signup')) = array[k] and not exists (select 1 from pg_temp.rows('fdt_signup'));
  perform pg_temp.done();
  assert not private.prepare_discord(1129);
  insert into public.kvk_minister_days values (1129, 1, '71 hours'), (1129, 4, '1 day');
  perform pg_temp.done();
  update public.discord_messages set requested_at = now() - interval '2 days';
  update public.kvk_minister_days set closes_before = '3 days 1 hour' where day = 1; -- Marks it as well, so take that back.
  update public.discord_messages set dirty = false, requested_at = now() - interval '2 days';
  assert private.prepare_discord(1129);
  perform pg_temp.done();
  delete from public.kvk_minister_days;
  insert into public.fdt_events (kingdom_id, starts_at, closes_at) values (1129, now() + interval '5 days', now() + interval '4 days');
  perform pg_temp.done();
  assert (select message_id is not null from pg_temp.rows('fdt_signup'));

  -- The form: the last player is known again, answers are merged, and others do not see them.
  s := public.discord_signup('kvk_signup', 1129, k, '52345678901234567', null);
  assert not s ? 'player' and jsonb_array_length(s -> 'days') = 2;
  perform public.save_discord_answers('kvk_signup', k, '52345678901234567', 1, '1', '{"truegold":5,"speed":80}');
  assert public.save_discord_answers('kvk_signup', k, '52345678901234567', 1, '1', '{"speed":null,"barracks":70}') = '{"1":{"truegold":5,"barracks":70}}';
  s := public.discord_signup('kvk_signup', 1129, k, '52345678901234567', null);
  assert s -> 'player' ->> 'name' = 'Anna' and s -> 'answers' -> '1' ->> 'truegold' = '5';
  assert public.discord_signup('kvk_signup', 1129, k, '62345678901234567', 1) -> 'answers' = '{}';
  assert public.discord_signup('fdt_signup', null, (select id::text from public.fdt_events), '52345678901234567', null) -> 'player' ->> 'id' = '1';
  perform pg_temp.fails('select public.discord_signup(''kvk_signup'', 1129, ''2020-01-01'', ''52345678901234567'', 1)', 'signup_closed');
  perform pg_temp.fails('select public.discord_signup(''fdt_signup'', null, ''0'', ''52345678901234567'', 1)', 'signup_closed');
end $$;

-- Published times go to alliances with a channel. A later change updates the same message.
select pg_temp.act('king');
select public.save_kvk_plan(1129, 1::smallint, '[{"slot":2,"player":1},{"slot":3,"player":2}]');
reset role;
do $$ declare j record; begin
  assert (select array_agg(split_part(key, '/', 2) || split_part(key, '/', 3)) from pg_temp.rows('kvk_result')) = '{1BDB}';
  select * into j from public.claim_discord_messages(1129) where topic = 'kvk_result';
  assert j.target = '32345678901234567' and j.message_id is null;
  perform public.finish_discord_message(j.id, j.target, '77', null);
end $$;
select pg_temp.act('king');
select public.save_kvk_plan(1129, 1::smallint, '[{"slot":3,"player":2}]');
select pg_temp.act('root');
select public.save_discord_alliance((select id from public.alliances where tag = 'GER'), '42345678901234567', true);
reset role;
do $$ begin
  assert (select array_agg(coalesce(message_id, '-') order by key) from public.claim_discord_messages(1129) where topic = 'kvk_result') = '{77,-}';
end $$;
rollback;
