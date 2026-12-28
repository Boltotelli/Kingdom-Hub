-- Alliance channels count as well now, so every kingdom is asked. Without anything to post this ends at once.
select cron.schedule('discord-post', '* * * * *', $$
  select private.discord_tick(id) from public.kingdoms $$);
