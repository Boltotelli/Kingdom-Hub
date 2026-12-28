-- Starts the function discord-post, but only when there is something to post.
create function private.discord_tick(p_kingdom integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.prepare_discord(p_kingdom) then return; end if;
  perform net.http_post(
    url := (select value from private.config where key = 'functions_url') || '/discord-post',
    body := jsonb_build_object('kingdom', p_kingdom),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_secret')),
    timeout_milliseconds := 5000);
end $$;
revoke execute on function private.discord_tick(integer) from public, anon, authenticated;

select cron.schedule('discord-post', '* * * * *', $$
  select private.discord_tick(kingdom_id) from (select distinct kingdom_id from public.discord_channels where enabled) k $$);
