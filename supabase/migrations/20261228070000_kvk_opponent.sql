-- KvK center: what the source knows about the other kingdom. One snapshot per KvK, replaced by every hourly import.
create table public.kvk_opponents (
  kingdom_id integer not null references public.kingdoms,
  starts_at timestamptz not null, -- Start of the preparation. The opponent is often known before it.
  opponent integer not null,
  observed_at timestamptz not null,
  data jsonb not null, -- Always read and replaced as a whole, see parseOpponent.
  primary key (kingdom_id, starts_at)
);

create function public.save_kvk_opponent(p_kingdom integer, p_starts_at timestamptz, p_data jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.kvk_opponents values (p_kingdom, p_starts_at, (p_data ->> 'kingdom_id')::integer, now(), p_data)
  on conflict (kingdom_id, starts_at) do update set opponent = excluded.opponent, observed_at = excluded.observed_at, data = excluded.data
$$;

alter table public.kvk_opponents enable row level security;
revoke all on public.kvk_opponents from anon, authenticated;
grant all on public.kvk_opponents to service_role;
grant select on public.kvk_opponents to anon, authenticated;
create policy read_public on public.kvk_opponents for select to anon, authenticated using (private.module_enabled(kingdom_id, 'kvk_ranking'));
revoke execute on function public.save_kvk_opponent(integer, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.save_kvk_opponent(integer, timestamptz, jsonb) to service_role;
