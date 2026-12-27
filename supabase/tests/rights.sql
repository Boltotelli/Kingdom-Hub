-- Who may read and change what. Everything is rolled back.
begin;
create function pg_temp.act(p_name text) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.uid', coalesce((select user_id::text from public.accounts where username = p_name), ''), true);
  if p_name = 'anon' then set local role anon; else set local role authenticated; end if;
end $$;
create function pg_temp.fails(p_sql text, p_message text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected failure (%): %', p_message, p_sql;
exception when others then
  if sqlerrm not like '%' || p_message || '%' or sqlerrm like 'expected failure%' then raise; end if;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

insert into public.kingdoms (id) values (1044);
insert into public.kingdom_modules values (1044, 'players', true);
insert into public.alliances (kingdom_id, tag, name) values (1044, 'NRW', 'Other');
insert into public.players (id, kingdom_id, name, alliance_tag, observed_at) values
  (1, 1129, 'Anna', 'BDB', now()), (2, 1044, 'Ben', 'NRW', now());

create function pg_temp.person(p_name text, p_role public.account_role, p_kingdom int, p_tag text) returns void language plpgsql as $$
declare u uuid;
begin
  insert into auth.users (email) values (p_name) returning id into u;
  insert into public.accounts (user_id, username, role, kingdom_id, alliance_id)
  values (u, p_name, p_role, p_kingdom, (select id from public.alliances where tag = p_tag and kingdom_id = p_kingdom));
end $$;
select pg_temp.person('root', 'super_admin', null, null), pg_temp.person('king', 'kingdom_admin', 1129, null),
  pg_temp.person('bdb-admin', 'alliance_admin', 1129, 'BDB'), pg_temp.person('ger-admin', 'alliance_admin', 1129, 'GER'),
  pg_temp.person('bdb-reader', 'member', 1129, 'BDB'), pg_temp.person('other-king', 'kingdom_admin', 1044, null);
insert into public.module_grants select id, 'players', 'read' from public.accounts where username in ('bdb-admin', 'bdb-reader');

-- Visitors see alliances but no players, accounts or logs.
select pg_temp.act('anon');
do $$ begin assert (select count(*) from public.alliances) = 6; end $$;
select pg_temp.fails('select 1 from public.players', 'permission denied');
select pg_temp.fails('select 1 from public.accounts', 'permission denied');
select pg_temp.fails('select public.link_inspect(''x'')', 'permission denied');
select pg_temp.fails('select public.my_account()', 'permission denied');

-- A signed-in user without an account has no rights at all.
reset role; insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000009', 'stranger');
select set_config('request.uid', '00000000-0000-0000-0000-000000000009', true); set local role authenticated;
do $$ begin
  assert public.my_account() is null;
  assert (select count(*) from public.players) = 0 and (select count(*) from public.accounts) = 0;
end $$;
select pg_temp.fails('select public.set_module(1129, ''laws'', true)', 'not_allowed');
select pg_temp.fails('select public.create_account(1129, ''evil'', ''super_admin'')', 'not_allowed');

-- Kingdoms are separate.
select pg_temp.act('king');
do $$ begin assert (select array_agg(id) from public.players) = '{1}'; end $$;
select pg_temp.fails('select public.set_player_note(2, ''x'')', 'not_allowed');
select pg_temp.fails('select public.create_account(1044, ''spy'', ''member'')', 'not_allowed');
select pg_temp.fails('select public.create_account(1129, ''king2'', ''kingdom_admin'')', 'not_allowed');
select pg_temp.fails('select public.save_alliance(1129, ''NEW'', ''New'', true, true)', 'not_allowed');
do $$ begin assert (select count(*) from public.accounts where username in ('other-king', 'root')) = 0; end $$;
select pg_temp.act('other-king');
do $$ begin assert (select array_agg(id) from public.players) = '{2}'; end $$;

-- Read is not write, and tables cannot be written directly.
select pg_temp.act('bdb-reader');
do $$ begin assert (select count(*) from public.players) = 1 and (select count(*) from public.accounts) = 1; end $$;
select pg_temp.fails('select public.set_player_note(1, ''x'')', 'not_allowed');
select pg_temp.fails('update public.players set name = ''x''', 'permission denied');
select pg_temp.fails('update public.accounts set role = ''super_admin''', 'permission denied');
select pg_temp.fails('select public.apply_roster(1129, ''BDB'', now(), 1, ''[]'')', 'permission denied');
do $$ begin assert (select count(*) from public.audit_events) = 0; end $$;

-- Alliance admins stay inside their alliance and their own rights.
select pg_temp.act('bdb-admin');
do $$ declare bdb uuid := (select id from public.alliances where tag = 'BDB'); ger uuid := (select id from public.alliances where tag = 'GER');
begin
  assert length(public.create_account(1129, 'Bdb-New', 'member', bdb, '{"players":"read"}')) = 64;
  assert (select count(*) from public.accounts where username = 'bdb-new') = 1;
  assert (select count(*) from public.accounts where username = 'ger-admin') = 0;
  perform pg_temp.fails(format('select public.create_account(1129, ''x-ger'', ''member'', %L)', ger), 'not_allowed');
  perform pg_temp.fails(format('select public.create_account(1129, ''x-adm'', ''alliance_admin'', %L)', bdb), 'not_allowed');
  perform pg_temp.fails(format('select public.create_account(1129, ''x-wri'', ''member'', %L, ''{"players":"write"}'')', bdb), 'grant_exceeds_own');
  perform pg_temp.fails(format('select public.update_account(%L, ''alliance_admin'', %L, false, ''{}'')',
    (select id from public.accounts where username = 'bdb-new'), bdb), 'not_allowed');
  perform pg_temp.fails(format('select public.update_account(%L, ''member'', %L, false, ''{"laws":"write"}'')',
    (select id from public.accounts where username = 'bdb-admin'), bdb), 'not_allowed');
end $$;

-- Rights an alliance admin does not hold survive their edits.
reset role; insert into public.module_grants select id, 'laws', 'write' from public.accounts where username = 'bdb-reader';
select pg_temp.act('bdb-admin');
do $$ declare t public.accounts; begin
  select * into t from public.accounts where username = 'bdb-reader';
  perform public.update_account(t.id, 'member', t.alliance_id, false, '{}');
  assert (select jsonb_object_agg(module, level) from public.module_grants where account_id = t.id) = '{"laws":"write"}';
end $$;

-- A switched-off module is closed for everybody.
select pg_temp.act('root');
do $$ begin
  assert (select count(*) from public.players) = 2;
  perform public.set_module(1129, 'players', false);
  assert (select count(*) from public.players) = 1;
end $$;
select pg_temp.fails('select public.set_player_note(1, ''x'')', 'not_allowed');
do $$ begin perform public.set_module(1129, 'players', true); perform public.set_player_note(1, ' Leads rallies '); end $$;
do $$ begin assert (select note from public.players where id = 1) = 'Leads rallies'; end $$;

-- One-time links work once, expire, and die with the account.
reset role;
do $$ declare v_token text; v_id uuid; v_user uuid; v jsonb; begin
  perform pg_temp.act('root');
  v_token := public.create_account(1129, 'newbie', 'member');
  reset role;
  select id into v_id from public.accounts where username = 'newbie';
  assert public.link_inspect(v_token) = '{"username":"newbie","is_new":true}';
  assert not exists (select 1 from public.account_links where token_hash = v_token), 'token stored in clear text';
  v := public.link_claim(v_token);
  assert v->>'username' = 'newbie' and public.link_claim(v_token) is null and public.link_inspect(v_token) is null;
  perform public.link_finish(v_token, null); -- failed attempt: usable again
  assert public.link_claim(v_token) is not null;
  insert into auth.users (email) values ('newbie') returning id into v_user;
  perform public.link_finish(v_token, v_user);
  assert (select user_id from public.accounts where id = v_id) = v_user;

  insert into auth.sessions (user_id) values (v_user);
  perform pg_temp.act('root');
  v_token := public.create_account_link(v_id);
  perform public.update_account(v_id, 'member', null, true, '{}');
  reset role;
  assert public.link_inspect(v_token) is null and not exists (select 1 from auth.sessions where user_id = v_user);
  perform pg_temp.act('newbie');
  assert public.my_account() is null;
  reset role;
  update public.accounts set disabled = false where id = v_id;
  perform pg_temp.act('root'); v_token := public.create_account_link(v_id); reset role;
  update public.account_links set expires_at = now() where account_id = v_id;
  assert public.link_inspect(v_token) is null and public.link_claim(v_token) is null;
end $$;

-- Admins see the log of their kingdom only.
select pg_temp.act('king');
do $$ begin assert (select count(*) from public.audit_events) > 0; end $$;
select pg_temp.act('other-king');
do $$ begin assert (select count(*) from public.audit_events) = 0; end $$;
rollback;
