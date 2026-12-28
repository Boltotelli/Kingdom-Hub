-- Small helpers for the tests: act as an account, expect a failure, add a person.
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
create function pg_temp.person(p_name text, p_role public.account_role, p_kingdom int, p_tag text) returns void language plpgsql as $$
declare u uuid;
begin
  insert into auth.users (email) values (p_name) returning id into u;
  insert into public.accounts (user_id, username, role, kingdom_id, alliance_id)
  values (u, p_name, p_role, p_kingdom, (select id from public.alliances where tag = p_tag and kingdom_id = p_kingdom));
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

