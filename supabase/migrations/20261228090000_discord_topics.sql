-- New topics for the bot. On their own, because Postgres only accepts new values after this has been committed.
alter type public.discord_topic add value 'kvk_signup';
alter type public.discord_topic add value 'fdt_signup';
alter type public.discord_topic add value 'kvk_result';
