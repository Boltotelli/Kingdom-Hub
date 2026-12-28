# Kingdom Hub

Web app for the alliances of Kingshot Kingdom 1129. Stage 1 contains accounts, rights, the player list and its automatic import.

## How it works

- **App**: a static React app (`src`). It has no server of its own.
- **Data and rights**: Supabase (`supabase/migrations`). Row level security decides what an account can read. All changes go through database functions that check rights again, so hiding a button is never the protection.
- **Accounts**: only for administration. An admin creates the account and gets a one-time link, valid for 7 days. The person opens it and sets their own password. A forgotten password works the same way. No e-mail is involved.
- **Import**: every 15 minutes the database starts the function `sync-rosters`. It loads the rosters of the NAP alliances about once an hour and those of all other listed alliances about once a day from mightpulse.com. An incomplete answer is refused. Notes entered by hand are never touched.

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
