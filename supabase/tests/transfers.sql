-- Transfers: only checked during a window, and only a newer profile in another kingdom counts. Everything is rolled back.
begin;
set local role service_role;
do $$ begin
  insert into public.players (id, kingdom_id, name, alliance_tag, observed_at) values
    (1, 1129, 'Gone', null, now() - interval '1 day'), (2, 1129, 'Here', 'PxL', now()),
    (3, 1129, 'Quiet', 'PxL', now() - interval '4 days'), (4, 1129, 'Came', null, now() - interval '1 hour'),
    (5, 1129, 'Unknown', null, now() - interval '1 day');
  assert not exists (select 1 from public.due_transfer_checks(1129, 10));
  perform public.save_transfer_window(jsonb_build_object('source_id', 'a', 'starts_at', now() + interval '1 day', 'ends_at', now() + interval '8 days'));
  assert not exists (select 1 from public.due_transfer_checks(1129, 10));
  perform public.save_transfer_window(jsonb_build_object('source_id', 'a', 'starts_at', now() - interval '9 days', 'ends_at', now() - interval '2 days'));
  assert (select array_agg(d) from public.due_transfer_checks(1129, 10) d) = '{1,4,5,3}';

  assert public.save_transfer_checks(1129, jsonb_build_array(
    jsonb_build_object('id', 1, 'kingdom_id', 1304, 'observed_at', now()),
    jsonb_build_object('id', 3, 'kingdom_id', 1129, 'observed_at', now()),
    jsonb_build_object('id', 4, 'kingdom_id', 1000, 'observed_at', now() - interval '2 days'),
    jsonb_build_object('id', 5, 'pending', true))) = 1;
  assert (select moved_to from public.players where id = 1) = 1304;
  assert (select array_agg(id) from public.players where left_kingdom_at is not null) = '{1}';
  assert (select (old_value, new_value) from public.player_history where player_id = 1) = ('1129'::text, '1304'::text);
  assert not exists (select 1 from public.due_transfer_checks(1129, 10));
  update public.players set transfer_checked_at = transfer_checked_at - interval '61 minutes';
  assert (select array_agg(d) from public.due_transfer_checks(1129, 10) d) = '{5}';

  -- Back in a roster of the kingdom.
  perform public.apply_roster(1129, 'PxL', now() + interval '1 minute', 1, '[{"id":1,"name":"Gone","kingdom_id":1129}]');
  assert (select left_kingdom_at is null and moved_to is null from public.players where id = 1);
  assert exists (select 1 from public.player_history where player_id = 1 and field = 'kingdom' and old_value = '1304' and new_value = '1129');
end $$;
select pg_temp.act('king');
select pg_temp.fails('select public.save_transfer_checks(1129, ''[]'')', 'permission denied%');
rollback;
