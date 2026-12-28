-- Discord messages. Everything is rolled back.
begin;
select pg_temp.person('root', 'super_admin', null, null), pg_temp.person('king', 'kingdom_admin', 1129, null);
update public.kingdom_modules set enabled = true where kingdom_id = 1129;
create function pg_temp.ban() returns void language sql as $$
  select public.save_penalty(1129, null, jsonb_build_object('kind', 'minister_ban', 'alliance_tag', 'BDB', 'reason', 'x', 'decided_by', 'NAP', 'starts_at', now())) $$;
create function pg_temp.rows(p_topic text) returns setof public.discord_messages language sql security definer as $$
  select * from public.discord_messages where topic::text = p_topic order by id $$;
grant execute on function pg_temp.ban(), pg_temp.rows(text) to authenticated;

-- Without a channel nothing is written down, so nothing old is posted later.
select pg_temp.act('king');
select pg_temp.ban();
select pg_temp.fails('select public.save_discord_channel(1129, ''bans'', ''12345678901234567'', true)', 'not_allowed');
select pg_temp.fails('select public.send_discord(1129, ''laws'', null, false)', 'not_allowed');
do $$ begin assert not exists (select 1 from public.discord_channels); end $$;
select pg_temp.act('anon');
select pg_temp.fails('select 1 from public.discord_messages', 'permission denied');
select pg_temp.act('root');
select pg_temp.fails('select public.save_discord_channel(1129, ''bans'', ''general'', true)', 'channel_invalid');
select pg_temp.fails('select public.send_discord(1129, ''laws'', null, false)', 'discord_off');
select public.save_discord_channel(1129, t::public.discord_topic, '12345678901234567', true) from unnest('{bans,laws,ministers}'::text[]) t;
select pg_temp.fails('select public.send_discord(1129, ''bans'', null, false)', 'not_found');
select pg_temp.act('king');
select pg_temp.ban();
reset role;
do $$ declare j record; begin
  assert (select count(*) from pg_temp.rows('bans')) = 1 and (select count(*) from pg_temp.rows('laws')) = 1;
  assert private.prepare_discord(1129);
  assert (select count(*) from public.claim_discord_messages(1129)) = 3 and not exists (select 1 from public.claim_discord_messages(1129));
  -- A change while the message is on its way is posted afterwards, as an update of the same message.
  perform private.discord_mark(1129, 'laws', 'laws');
  assert not exists (select 1 from public.claim_discord_messages(1129));
  perform public.finish_discord_message(id, '12345678901234567', '9' || id, null) from public.discord_messages;
  select * into j from public.claim_discord_messages(1129);
  assert j.topic = 'laws' and j.message_id is not null;
  perform public.finish_discord_message(j.id, '12345678901234567', null, 'message_deleted');
  -- Failed means failed. Only a person or a new change tries again.
  assert not private.prepare_discord(1129) and (select message_id is not null and error = 'message_deleted' from pg_temp.rows('laws'));
end $$;
select pg_temp.act('root');
select public.send_discord(1129, 'laws', null, true);
reset role;
do $$ declare j record; begin
  select * into j from public.claim_discord_messages(1129);
  assert j.topic = 'laws' and j.message_id is null;
  update public.discord_messages set claimed_at = now() - interval '6 minutes' where id = j.id;
  assert not private.prepare_discord(1129) and (select error = 'no_answer' from pg_temp.rows('laws'));
  -- The ministers message is renewed every day.
  update public.discord_messages set requested_at = now() - interval '1 day' where topic = 'ministers';
  assert private.prepare_discord(1129) and (select dirty from pg_temp.rows('ministers'));
end $$;
-- Another channel gets its own message. A topic that is off, or whose module is off, posts nothing.
select pg_temp.act('root');
select public.save_discord_channel(1129, 'ministers', '22345678901234567', true);
reset role;
do $$ declare j record; begin
  select * into j from public.claim_discord_messages(1129) where topic = 'ministers';
  assert j.target = '22345678901234567' and j.message_id is null;
  perform public.finish_discord_message(j.id, j.target, '77', null);
  update public.kingdom_modules set enabled = false where module = 'event_ministers';
  perform private.discord_mark(1129, 'ministers', 'ministers');
  assert (select not dirty from pg_temp.rows('ministers'));
end $$;
rollback;
