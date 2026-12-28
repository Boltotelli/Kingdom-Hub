-- Starts the function redeem-codes, but only when there is work. The signing text of the official redemption page is kept in Vault
-- under the name gift_code_salt and is entered by hand.

create function public.gift_code_salt() returns text
language sql stable security definer set search_path = '' as $$ select decrypted_secret from vault.decrypted_secrets where name = 'gift_code_salt' $$;

create function private.redeemer_tick(p_kingdom integer) returns void
language plpgsql security definer set search_path = '' as $$
declare v_work text[] := private.prepare_redeemer(p_kingdom);
begin
  if v_work = '{}' then return; end if;
  perform net.http_post(
    url := (select value from private.config where key = 'functions_url') || '/redeem-codes',
    body := jsonb_build_object('kingdom', p_kingdom, 'work', v_work),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_secret')),
    timeout_milliseconds := 5000);
end $$;

revoke execute on function public.gift_code_salt(), private.redeemer_tick(integer) from public, anon, authenticated;
grant execute on function public.gift_code_salt() to service_role;

select cron.schedule('redeem-codes', '* * * * *', $$
  select private.redeemer_tick(kingdom_id) from public.kingdom_modules where module = 'redeemer' and enabled $$);
