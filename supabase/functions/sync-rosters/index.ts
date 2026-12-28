// Imports alliance rosters, the kings, KvK points, the KvK opponent, event dates and transfers from MightPulse. Started every 15 minutes by the database, or by hand.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import {
  parseAllianceList, parseEvents, parseKingdom, parseKvkPoints, parseOpponent, parsePlayerKingdom, parseReigns, parseRoster, parseTransferWindow,
} from '../../../src/lib/mightpulse.ts';

const API = 'https://mightpulse.com/api';
const ROSTERS_PER_RUN = 10; // About 100 alliances once a day plus five NAP alliances once an hour.
const PAUSE_MS = 1500;
// Questions about single players go to the official interface: 60 a minute and 5000 a day are free with a key.
const PLAYER_API = 'https://api.mightpulse.com/v1/players';
const PLAYERS_PER_RUN = 30;
const PLAYER_PAUSE_MS = 1100;

async function getJson(path: string) {
  const response = await fetch(`${API}/${path}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'kingdom-hub/1' },
    signal: AbortSignal.timeout(40_000),
  });
  if (!response.ok) throw new Error(`MightPulse answered ${response.status}`);
  return response.json();
}

Deno.serve(async (request) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const allowed = await db.rpc('check_sync_secret', { p_secret: request.headers.get('x-sync-secret') ?? '' });
  if (allowed.data !== true) return Response.json({ error: 'not_allowed' }, { status: 401 });
  const { kingdom } = await request.json().catch(() => ({}));
  if (!Number.isInteger(kingdom)) return Response.json({ error: 'kingdom_missing' }, { status: 400 });

  const run = await db.from('sync_runs').insert({ kingdom_id: kingdom }).select('id').single();
  if (run.error) return Response.json({ error: run.error.message }, { status: 500 });

  // The caller only waits a few seconds, so the import continues after the answer.
  EdgeRuntime.waitUntil(importRosters(db, kingdom, run.data.id));
  return Response.json({ started: run.data.id }, { status: 202 });
});

// deno-lint-ignore no-explicit-any
async function importRosters(db: any, kingdom: number, runId: number) {
  const result = { rosters_ok: 0, rosters_failed: 0, players_seen: 0, error: null as string | null };
  const call = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(name, args);
    if (error) throw new Error(error.message);
    return data;
  };
  try {
    // One call a day is enough: the source records this list once a day.
    const newest = await db.from('sync_runs').select('id').eq('kingdom_id', kingdom)
      .gte('started_at', new Date(new Date().setUTCHours(1, 0, 0, 0)).toISOString()).lt('id', runId).limit(1);
    const known = await db.from('roster_sources').select('tag', { count: 'exact', head: true }).eq('kingdom_id', kingdom);
    if (!newest.data?.length || (known.count ?? 0) < 20) {
      try {
        const rows = parseAllianceList(await getJson(`kingdoms/${kingdom}/ingame-ranks`));
        await call('save_roster_sources', { p_kingdom: kingdom, p_rows: rows });
      } catch (error) {
        result.error = `Alliance list: ${(error as Error).message}`; // Known rosters are still imported.
      }
    }

    // King and events once an hour. A failure here never stops the rosters.
    const info = await db.from('kingdom_info').select('observed_at').eq('kingdom_id', kingdom).maybeSingle();
    if (!info.data || Date.parse(info.data.observed_at) < Date.now() - 55 * 60_000) {
      try {
        const body = await getJson(`kingdoms/${kingdom}`);
        const page = parseKingdom(body, kingdom);
        const events = parseEvents(await getJson(`kingdoms/${kingdom}/events`));
        await call('save_kingdom_info', { p_kingdom: kingdom, p_info: page, p_events: events });
        await call('start_kvk_season', { p_kingdom: kingdom });
        await call('save_reigns', { p_kingdom: kingdom, p_rows: parseReigns(body, kingdom) });
        const points = await getJson(`kvk/ranks/${kingdom}`);
        const kvk = parseKvkPoints(points, kingdom);
        await call('save_kvk_points', { p_kingdom: kingdom, p_season: kvk.season, p_rows: kvk.rows });
        const transfers = parseTransferWindow(await getJson('transfer-predictions'));
        if (transfers) await call('save_transfer_window', { p_window: transfers });
        // The match stays on the page long after the KvK. Ten days cover the preparation and the battle.
        const { kvk_opponent: opponent, kvk_prep_start: prepStart } = page;
        if (opponent && prepStart && Date.now() < Date.parse(prepStart) + 10 * 86_400_000) {
          const other = await getJson(`kingdoms/${opponent}`);
          const ranks = await getJson(`kingdoms/${opponent}/ingame-ranks`);
          await call('save_kvk_opponent', { p_kingdom: kingdom, p_starts_at: prepStart, p_data: parseOpponent(body, other, ranks, points, kingdom, prepStart) });
        }
      } catch (error) {
        result.error = `King and events: ${(error as Error).message}`;
      }
    }

    const due = await call('due_rosters', { p_kingdom: kingdom, p_limit: ROSTERS_PER_RUN });
    for (const [index, { tag, is_nap }] of due.entries()) {
      if (index) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
      try {
        const query = new URLSearchParams({ kid: String(kingdom), slug: tag });
        if (is_nap) query.set('refresh', '1');
        const roster = parseRoster(await getJson(`alliances/lookup?${query}`), kingdom, tag);
        result.players_seen += await call('apply_roster', {
          p_kingdom: kingdom, p_tag: tag, p_observed_at: roster.observedAt, p_expected: roster.expected, p_members: roster.members,
        });
        await call('save_mystic_scores', { p_kingdom: kingdom, p_rows: roster.members.map((m) => ({ id: m.id, score: m.mystic_score })) });
        result.rosters_ok++;
      } catch (error) {
        result.rosters_failed++;
        await call('roster_failed', { p_kingdom: kingdom, p_tag: tag, p_error: (error as Error).message });
      }
    }
    try {
      const players = await call('due_transfer_checks', { p_kingdom: kingdom, p_limit: PLAYERS_PER_RUN });
      if (players.length) await checkTransfers(players, (rows) => call('save_transfer_checks', { p_kingdom: kingdom, p_rows: rows }));
    } catch (error) {
      result.error = `Transfers: ${(error as Error).message}`;
    }
  } catch (error) {
    result.error = (error as Error).message;
  }
  await db.from('sync_runs').update({ ...result, finished_at: new Date().toISOString() }).eq('id', runId);
}

// Empty while no transfer window is open. Answers are saved even if a later question fails.
async function checkTransfers(players: number[], save: (rows: object[]) => Promise<unknown>) {
  const key = Deno.env.get('MIGHTPULSE_API_KEY');
  if (!key) throw new Error('MIGHTPULSE_API_KEY is missing');
  const rows: { id: number; kingdom_id?: number | null; pending?: boolean }[] = [];
  try {
    for (const [index, id] of players.entries()) {
      if (index) await new Promise((resolve) => setTimeout(resolve, PLAYER_PAUSE_MS));
      const response = await fetch(`${PLAYER_API}/${id}`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${key}`, 'User-Agent': 'kingdom-hub/1' },
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 202) rows.push({ id, pending: true });
      else if (response.status === 404) rows.push({ id });
      else if (!response.ok) throw new Error(`MightPulse answered ${response.status}`);
      else rows.push(parsePlayerKingdom(await response.json(), id));
    }
  } finally {
    if (rows.length) await save(rows);
  }
  // Single unknown players are normal. If a whole batch is unknown, the interface has changed, and that must not look like "nobody left".
  if (rows.length >= 10 && !rows.some((row) => row.kingdom_id || row.pending)) throw new Error('MightPulse knows none of the players');
}
