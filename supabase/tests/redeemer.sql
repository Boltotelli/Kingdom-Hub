-- Gift codes. Everything is rolled back.
begin;
select pg_temp.person('king', 'kingdom_admin', 1129, null), pg_temp.person('bdb', 'member', 1129, 'BDB'), pg_temp.person('other', 'member', 1129, 'BDB');
insert into public.module_grants select id, 'redeemer', 'write' from public.accounts where username = 'bdb';
update public.kingdom_modules set enabled = true where kingdom_id = 1129;
insert into public.players (id, kingdom_id, name, alliance_tag, observed_at, last_active_at, left_kingdom_at) values
  (1, 1129, 'Known active', 'BDB', now(), now(), null), (2, 1129, 'No data', 'GER', now(), null, null), (3, 1129, 'Inactive', 'BDB', now(), now() - interval '40 days', null),
  (4, 1129, 'Old roster', 'BDB', now() - interval '25 hours', now(), null), (5, 1129, 'Left', null, now(), now(), now()), (6, 1129, 'Banned', 'GER', now(), now(), null);
insert into public.penalties (kingdom_id, kind, player_id, player_name, reason, decided_by, starts_at) values (1129, 'nap_exclusion', 6, 'Banned', 'x', 'NAP', now() - interval '1 day');
create function pg_temp.claim() returns bigint language sql as $$
  update public.redeemer_settings set next_request_at = now(); select player_id from public.claim_redeem_job(1129) $$;
create function pg_temp.finish(p_outcome text, p_wait int default 0) returns void language sql as $$
  select public.finish_redeem_job((select claim_token from public.redeem_jobs where status = 'processing'), p_outcome, 1, 'm', p_wait) $$;

-- Off means off, also with a code waiting.
select pg_temp.act('king');
select public.add_gift_code(1129, ' HELLO '), public.add_gift_code(1129, 'HELLO');
select pg_temp.fails('select public.add_gift_code(1129, ''no code'')', 'code_invalid');
select pg_temp.fails('select public.claim_redeem_job(1129)', 'permission denied');
reset role;
do $$ begin
  assert (select array_agg(x order by x) from private.redeem_recipients(1129) x) = '{1,2}';
  assert private.prepare_redeemer(1129) = '{}' and not exists (select 1 from public.redeem_jobs) and pg_temp.claim() is null;
end $$;

-- Rights: officers only change opt-outs of their own alliance, others see nothing.
select pg_temp.act('bdb');
select pg_temp.fails('select public.save_redeemer(1129, true, true)', 'not_allowed');
select pg_temp.fails('select public.set_redeemer_opt_out(1129, 2, true)', 'not_allowed');
select public.set_redeemer_opt_out(1129, 1, true), public.set_redeemer_opt_out(1129, 1, false);
select pg_temp.act('other');
do $$ begin assert not exists (select 1 from public.gift_codes); end $$;
select pg_temp.fails('select public.redeemer_overview(1129)', 'not_allowed');
select pg_temp.act('anon');
select pg_temp.fails('select 1 from public.redeem_jobs', 'permission denied');

select pg_temp.act('king');
select public.save_redeemer(1129, true, true);
reset role;
do $$ declare i int; begin
  assert private.prepare_redeemer(1129) = '{discover,send}' and private.prepare_redeemer(1129) = '{send}';
  assert (select count(*) from public.redeem_jobs) = 2;
  -- One request at a time, at least two seconds apart, one result per player and code.
  assert pg_temp.claim() = 1 and not exists (select 1 from public.claim_redeem_job(1129));
  perform pg_temp.finish('sent');
  assert pg_temp.claim() = 2 and pg_temp.claim() is null;
  -- A busy server pauses everything. After five attempts the job has failed.
  perform pg_temp.finish('retry', 60);
  assert (select next_request_at > now() + interval '50 seconds' from public.redeemer_settings) and pg_temp.claim() is null;
  for i in 2..5 loop
    update public.redeem_jobs set next_attempt_at = now() where player_id = 2;
    assert pg_temp.claim() = 2;
    perform pg_temp.finish('retry');
  end loop;
  assert (select status = 'failed' and attempts = 5 from public.redeem_jobs where player_id = 2);
  -- A worker that vanished gives its job back.
  update public.redeem_jobs set status = 'processing', attempts = 1, updated_at = now() - interval '2 minutes' where player_id = 2;
  assert pg_temp.claim() = 2;
  -- A dead code stops its queue and is not added again by the search.
  perform pg_temp.finish('used_up');
  perform public.save_found_codes(1129, '[{"code":"HELLO"},{"code":"NEXT","expires_at":"2099-01-01"}]', null);
  assert (select state from public.gift_codes where code = 'HELLO') = 'used_up';
  assert (select array_agg(status) from public.redeem_jobs) = '{sent}';
  perform private.prepare_redeemer(1129);
  assert (select count(*) from public.redeem_jobs where code = 'NEXT') = 2;
  -- Who is banned or leaves after queueing gets nothing any more.
  update public.players set left_kingdom_at = now() where id = 1;
  assert pg_temp.claim() = 2;
  perform pg_temp.finish('already_redeemed');
  assert pg_temp.claim() is null;
  update public.gift_codes set expires_at = now() where code = 'NEXT';
  update public.gift_codes set ended_at = now() - interval '3 days' where code = 'HELLO';
  perform private.prepare_redeemer(1129);
  assert (select state from public.gift_codes where code = 'NEXT') = 'expired';
  assert (select array_agg(code || status) from public.redeem_jobs) = '{NEXTalready_redeemed}';
end $$;
select pg_temp.act('king');
select public.set_redeemer_opt_out(1129, 2, true);
do $$ begin assert public.redeemer_overview(1129) @> '{"recipients": 0, "opt_outs": [{"id": 2}]}'; end $$;
rollback;
