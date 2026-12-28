# Kingdom Hub

Web app for the alliances of Kingshot Kingdom 1129. It contains accounts and rights, the player list with its automatic import, the overview page, the NAP laws, bans, the weekly calendar, the castle rotation, the KvK center, sanctuaries and fortresses, event ministers, KvK ministers, the Flamedragon Tyrant and gift codes.

## How it works

- **App**: a static React app (`src`). It has no server of its own.
- **Data and rights**: Supabase (`supabase/migrations`). Row level security decides what an account can read. All changes go through database functions that check rights again, so hiding a button is never the protection.
- **Accounts**: only for administration. An admin creates the account and gets a one-time link, valid for 7 days. The person opens it and sets their own password. A forgotten password works the same way. No e-mail is involved.
- **Users and modules**: a new user starts without rights. The page of the user sets no access, read or write for each module. The page Modules only switches a module on or off for the whole kingdom. Rights can be set before a module is on.
- **Import**: every 15 minutes the database starts the function `sync-rosters`. It loads the rosters of the NAP alliances about once an hour and those of all other listed alliances about once a day from mightpulse.com. An incomplete answer is refused. Notes entered by hand are never touched. King, KvK opponent, event dates and the next transfer window come along once an hour.
- **Transfers**: players can only leave during a transfer window. From its start until three days after its end the import asks once a day for the kingdom of every player who is missing from the rosters. This uses the official MightPulse interface and needs the Edge Function secret `MIGHTPULSE_API_KEY`. People with write access can correct the result by hand.
- **Laws**: edited as drafts and published together. Every earlier version stays in the archive.
- **Bans**: against a player ID or an alliance. The status is computed at every read, so a ban ends on time without a job. If a player leaves the kingdom, the bans rest. As soon as the import finds the player in a roster again, they apply again. Violations, warnings, internal notes and pictures that were not released stay internal.
- **Calendar**: weeks start on Monday 00:00 UTC. Changing a running series ends it and continues as a new one, so past dates stay as they were. Overlaps between alliances only cause a warning. Kingdom events repeat in a fixed cycle, mostly 28 days, so the calendar shows future ones as expected until the source lists them. Castle Battle and KvK Castle Battle take turns every second Saturday. Transfer windows have no fixed cycle and are never guessed.
- **Castle rotation**: while an alliance of the rotation rules, every member is owed an equal share of that time. Whoever is furthest behind is proposed next. King, Supreme King and Transfer Manager have separate accounts. Imported kings count only after somebody confirmed their alliance. The count starts with the Castle Battle on 16 January 2027.
- **KvK center**: the strongest alliances and players of the current opponent, taken from MightPulse once an hour, next to our own ranking. The leaderboards behind it are recorded about once a day. The last snapshot of each KvK is kept.
- **KvK ranking**: preparation points divided by power^0.7 × members^0.3. Power and members are kept as they were at the start of the preparation.
- **Sanctuaries and fortresses**: the KvK ranking proposes who gets what, one after the other. Only a confirmed decision counts.
- **Event ministers**: computed from the calendar with the priorities of the existing bot (`src/lib/ministers.ts`). Only the chosen people are stored. A NAP exclusion or minister ban removes them.
- **Gift codes**: off until an admin starts them. Two switches, search and redeem. One job per player and code, one request every two seconds, five attempts at most. A roster older than 24 hours holds redeeming back. Needs the secret `gift_code_salt` in Supabase Vault. Only one redeemer may run for a kingdom at a time.
- **KvK ministers**: a survey without an account, only with the player ID. It opens a week before the preparation and closes twelve hours before each day, unless an admin moves the closing time. The day with construction ranks by possible points (`src/lib/construction.ts`), the others by speedups, and the highest gets their earliest free half hour first, as in the survey of Kingdom 1044. Nothing is public until somebody publishes the plan. Old plans stay as the archive.
- **Flamedragon Tyrant**: a sign-up without an account, and a planner for two legions of 60 with roles, leads, notes and pictures (`src/lib/fdt.ts`, `src/planimage.ts`). The draft saves by itself and is refused if somebody else saved first.
- **Sign-ups** can be changed by anyone who knows the player ID, so answers are never handed out by ID. The form only remembers them on the same device.
- **Discord**: a bot posts the NAP laws, new bans, the weekly calendar and the event ministers (`supabase/functions/discord-post`). It also posts sign-up buttons for KvK ministers and the Flamedragon Tyrant, and the published minister times in the channel of each alliance. A super admin sets the channels on the page Discord, and nothing is posted before that. Laws and ministers keep one message that is updated. A failed message is never repeated by itself. Clicks go to `supabase/functions/discord-interactions`, which checks the signature of Discord. The first sign-up message sets this address in the Discord app by itself, unless another program already uses the bot for buttons or commands. What somebody answers on Discord stays stored for 180 days to fill in the form again, and only their Discord account sees it. Needs the Edge Function secret `DISCORD_BOT_TOKEN` and the bot rights View Channel, Send Messages and Embed Links.

| Role | Can do |
| --- | --- |
| Super admin | Everything, in every kingdom; the only role that changes modules, alliances and languages |
| Kingdom admin | All enabled modules and the accounts of one kingdom, except other kingdom admins |
| Alliance admin | Officer accounts of their own alliance, and never more rights than they have |
| Officer | Only the modules an admin allowed, to read or to edit |

A player counts as active if they were seen online or their power changed within 30 days. Alliance tags are case sensitive: PxL and pxl are two alliances.

## Development

Needs Node 22.18 or newer. The database tests also need PostgreSQL 15 or newer.

```
npm ci
npm run dev
npm test             # parsers, CSV, passwords
npm run test:db      # rights, separation of kingdoms, import rules
npm run build
```

`.env` points to the test system. Its two values are public by design. Secret keys never belong in this public repository; `npm run check:secrets` looks for them.

## Branches

- `develop` is the test system on GitHub Pages.
- `main` is production, later.

New SQL migrations have to revoke execute from `public` on every function they add, because PostgreSQL opens new functions to everyone.
