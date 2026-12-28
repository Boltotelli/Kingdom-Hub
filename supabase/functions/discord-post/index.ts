// Posts and updates the messages of the hub on Discord. Started by the database when something changed.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { castleBattles, DAY, expectedEvents, occurrences, type Exception, type KingdomEvent, type Series } from '../../../src/lib/calendar.ts';
import { banMessage, fdtSignupMessage, kvkSignupMessage, lawsMessage, ministersMessage, ministerTimesMessage, weekMessage, type Message } from '../../../src/lib/discord.ts';
import type { MinisterDay } from '../../../src/lib/kvkministers.ts';
import { allocate } from '../../../src/lib/ministers.ts';

const DISCORD = 'https://discord.com/api/v10';

Deno.serve(async (request) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const allowed = await db.rpc('check_sync_secret', { p_secret: request.headers.get('x-sync-secret') ?? '' });
  if (allowed.data !== true) return Response.json({ error: 'not_allowed' }, { status: 401 });
  const { kingdom } = await request.json().catch(() => ({}));
  if (!Number.isInteger(kingdom)) return Response.json({ error: 'kingdom_missing' }, { status: 400 });
  // The caller only waits a few seconds, so the work continues after the answer.
  EdgeRuntime.waitUntil(postAll(db, kingdom).catch((error) => console.error((error as Error).message)));
  return Response.json({ started: true }, { status: 202 });
});

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
async function ok(request: PromiseLike<{ data: any; error: { message: string } | null }>) {
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  return data;
}

async function postAll(db: Db, kingdom: number) {
  const jobs = await ok(db.rpc('claim_discord_messages', { p_kingdom: kingdom }));
  let ready = false;
  for (const [index, job] of jobs.entries()) {
    if (index) await new Promise((resolve) => setTimeout(resolve, 1200)); // Discord allows about five messages in five seconds for a channel.
    let id: string | null = null, problem: string | null = null;
    try {
      if (!ready && job.topic.endsWith('_signup')) { await connectButtons(db); ready = true; }
      const body = await write(db, kingdom, job.topic, job.key, Boolean(job.message_id));
      if (body) id = await post(job.target, job.message_id, body);
    } catch (error) {
      problem = (error as Error).message;
    }
    await ok(db.rpc('finish_discord_message', { p_id: job.id, p_channel: job.target, p_message: id, p_error: problem }));
  }
}

async function discord(method: string, path: string, body?: object) {
  const token = Deno.env.get('DISCORD_BOT_TOKEN');
  if (!token) throw new Error('token_missing');
  const response = await fetch(`${DISCORD}${path}`, {
    method,
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'DiscordBot (https://github.com/Boltotelli/Kingdom-Hub, 1)' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = await response.json().catch(() => ({}));
  if (response.ok) return answer;
  const known: Record<number, string> = { 10003: 'channel_unknown', 10008: 'message_deleted', 50001: 'no_access', 50013: 'no_access' };
  throw new Error(known[answer.code] ?? (response.status === 401 ? 'token_wrong' : `Discord answered ${response.status}: ${answer.message ?? ''}`));
}

async function post(channel: string, message: string | null, body: Message): Promise<string> {
  return (await discord(message ? 'PATCH' : 'POST', `/channels/${channel}/messages${message ? `/${message}` : ''}`, body)).id;
}

// Tells Discord where clicks go. Discord then sends no clicks or commands to any other program with this bot, so a bot that is already in use is left alone.
async function connectButtons(db: Db) {
  const url = `${Deno.env.get('SUPABASE_URL')}/functions/v1/discord-interactions`;
  const app = await discord('GET', '/applications/@me');
  if (app.interactions_endpoint_url && app.interactions_endpoint_url !== url) throw new Error('bot_in_use');
  await ok(db.rpc('save_discord_app', { p_key: app.verify_key }));
  if (app.interactions_endpoint_url) return;
  if ((await discord('GET', `/applications/${app.id}/commands`)).length) throw new Error('bot_in_use');
  await discord('PATCH', '/applications/@me', { interactions_endpoint_url: url });
}

// The text always comes from the current data, so a late message is never out of date.
async function write(db: Db, kingdom: number, topic: string, key: string, posted: boolean): Promise<Message | null> {
  if (topic === 'laws') {
    const laws = await ok(db.from('law_versions').select('number, text').eq('kingdom_id', kingdom).is('valid_to', null));
    return laws.length || posted ? lawsMessage(kingdom, laws) : null; // Nothing to post before the first publication.
  }
  if (topic === 'bans') {
    const ban = await ok(db.from('penalties').select('kind, player_id, player_name, alliance_tag, reason, decided_by, starts_at, ends_at, lifted_at, penalty_laws(law_id)')
      .eq('id', Number(key)).eq('kingdom_id', kingdom).single());
    if (ban.lifted_at) return null;
    const ids = ban.penalty_laws.map((l: { law_id: number }) => l.law_id);
    const laws = ids.length ? await ok(db.from('law_versions').select('number').in('law_id', ids).is('valid_to', null)) : [];
    return banMessage({ ...ban, laws: laws.map((l: { number: number }) => l.number) });
  }
  const now = Date.now();
  if (topic === 'kvk_signup') {
    const round = await ok(db.rpc('kvk_minister_round', { p_kingdom: kingdom }));
    if (!round || !round.round.startsWith(key)) return null;
    return posted || round.days.some((d: { closes_at: string }) => Date.parse(d.closes_at) > now) ? kvkSignupMessage(kingdom, key, round.days, now) : null;
  }
  if (topic === 'fdt_signup') {
    const event = await ok(db.from('fdt_events').select('id, starts_at, closes_at').eq('id', Number(key)).eq('kingdom_id', kingdom).maybeSingle());
    return posted || (event && Date.parse(event.closes_at) > now) ? fdtSignupMessage(kingdom, event, now) : null;
  }
  if (topic === 'kvk_result') {
    const [round, day, tag] = key.split('/') as [string, string, string];
    const own = (table: string, columns: string) => ok(db.from(table).select(columns).eq('kingdom_id', kingdom).eq('round', `${round}T00:00:00Z`).eq('day', Number(day)).eq('alliance_tag', tag).limit(1000));
    const [slots, signups] = await Promise.all([own('kvk_minister_slots', 'slot, player_id, player_name'), own('kvk_minister_signups', 'player_id, player_name')]);
    if (!slots.length && !posted) return null;
    const waiting = signups.filter((s: { player_id: number }) => !slots.some((x: { player_id: number }) => x.player_id === s.player_id)).map((s: { player_name: string }) => s.player_name);
    return ministerTimesMessage(tag, round, Number(day) as MinisterDay, slots, waiting);
  }
  const today = Math.floor(now / DAY) * DAY;
  const from = topic === 'week' ? Date.parse(`${key}T00:00:00Z`) : now;
  const to = topic === 'week' ? from + 7 * DAY : today + 7 * DAY;
  const [series, alliances] = await Promise.all([
    ok(db.from('event_series').select('id, alliance_id, kind, title, slot, round, starts_at, duration_minutes, every_days, ends_at, event_exceptions(series_id, occurrence, new_start)').eq('kingdom_id', kingdom)),
    ok(db.from('alliances').select('id, tag').eq('kingdom_id', kingdom)),
  ]) as [(Series & { event_exceptions: Exception[] })[], { id: string; tag: string }[]];
  const tagOf = (id: string | null) => alliances.find((a) => a.id === id)?.tag ?? '?';
  // One more day on both sides for the ministers, because events at the edges can overlap.
  const edge = topic === 'week' ? 0 : DAY;
  const dates = occurrences(series, series.flatMap((s) => s.event_exceptions), from - edge, to + edge);
  if (topic === 'week') {
    const known = await ok(db.from('kingdom_events').select('name, starts_at, ends_at').eq('kingdom_id', kingdom).gt('ends_at', new Date(from - 57 * DAY).toISOString())) as KingdomEvent[];
    const events = [...known.filter((e) => Date.parse(e.starts_at) < to && Date.parse(e.ends_at) > from), ...expectedEvents(known, from, to, now), ...castleBattles(known, from, to)]
      .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.name.localeCompare(b.name));
    return weekMessage(from, dates, events, tagOf);
  }
  const [entries, bookings] = await Promise.all([
    ok(db.from('event_ministers').select('alliance_id, kind, slot, occurrence, role, player_name').eq('kingdom_id', kingdom).gt('occurrence', new Date(now - 15 * DAY).toISOString())),
    ok(db.from('minister_bookings').select('role, title, player_name, starts_at, ends_at').eq('kingdom_id', kingdom).gt('ends_at', new Date(now - DAY).toISOString())),
  ]);
  return ministersMessage(allocate(dates, bookings), entries, bookings, tagOf, from, to);
}
