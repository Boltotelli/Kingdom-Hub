export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export interface Series {
  id: number; alliance_id: string | null; kind: string; title: string | null; slot: number | null; round: string | null;
  starts_at: string; duration_minutes: number; every_days: number | null; ends_at: string | null;
}
export interface Exception { series_id: number; occurrence: string; new_start: string | null }
export interface Occurrence { series: Series; regular: number; start: number; end: number; moved: boolean; cancelled: boolean }

// Weeks run from Monday 00:00 UTC. The epoch was a Thursday.
export const weekStart = (time: number) => Math.floor((time - 4 * DAY) / (7 * DAY)) * 7 * DAY + 4 * DAY;

// Every date that touches the window, with single changes applied. Cancelled dates are kept and marked.
export function occurrences(series: Series[], exceptions: Exception[], from: number, to: number): Occurrence[] {
  const changes = new Map(exceptions.map((e) => [`${e.series_id}/${Date.parse(e.occurrence)}`, e]));
  const result: Occurrence[] = [];
  const add = (s: Series, regular: number) => {
    const change = changes.get(`${s.id}/${regular}`);
    const start = change?.new_start ? Date.parse(change.new_start) : regular;
    const end = start + s.duration_minutes * 60_000;
    if (end > from && start < to) result.push({ series: s, regular, start, end, moved: Boolean(change?.new_start), cancelled: change?.new_start === null });
  };
  for (const s of series) {
    const first = Date.parse(s.starts_at);
    const last = s.ends_at ? Date.parse(s.ends_at) : Infinity;
    if (!s.every_days) { add(s, first); continue; }
    const step = s.every_days * DAY;
    const seen = new Set<number>();
    const begin = first + Math.max(0, Math.floor((from - s.duration_minutes * 60_000 - first) / step)) * step;
    for (let at = begin; at < to && at < last; at += step) { seen.add(at); add(s, at); }
    // Dates moved into this window from elsewhere.
    for (const e of exceptions) {
      const regular = Date.parse(e.occurrence);
      if (e.series_id === s.id && e.new_start && !seen.has(regular)) add(s, regular);
    }
  }
  return result.sort((a, b) => a.start - b.start || rank(a.series) - rank(b.series));
}

// SSL legion 1, SSL legion 2, Swordland legion 1, legion 2, Tri-Alliance, Bear Trap.
export function rank(s: Series): number {
  if (s.kind === 'summit_league') return s.slot === 1 ? 1 : 2;
  if (s.kind === 'swordland') return s.slot === 1 ? 3 : 4;
  return s.kind === 'tri_alliance' ? 5 : s.kind === 'bear_trap' ? 6 : 7;
}

// Overlaps between different alliances: they compete for the same ministers. Only a warning.
export function conflicts(all: Occurrence[]): Map<Occurrence, Occurrence[]> {
  const relevant = all.filter((o) => !o.cancelled && o.series.alliance_id && o.series.kind !== 'other');
  return new Map(relevant.map((o) => [o, relevant.filter((other) =>
    other.series.alliance_id !== o.series.alliance_id && other.start < o.end && o.start < other.end)] as const).filter(([, list]) => list.length));
}

// The five preparation days run until 10:00 UTC on day six, as in the season before. A new one follows every 28 days.
export function kvkPhase(prepStart: string | null, now: number) {
  if (!prepStart) return null;
  const start = Date.parse(prepStart);
  if (now < start) return { phase: 'before', until: start, expected: false } as const;
  if (now < start + 5 * DAY + 10 * HOUR) return { phase: 'prep', until: start + 5 * DAY + 10 * HOUR, expected: false } as const;
  if (now < start + 8 * DAY) return { phase: 'battle', until: start + 8 * DAY, expected: false } as const;
  return { phase: 'before', until: start + Math.ceil((now - start) / (28 * DAY)) * 28 * DAY, expected: true } as const;
}

export interface KingdomEvent { name: string; starts_at: string; ends_at: string; expected?: boolean }

// Nearly all kingdom events return after 28 days. These come more often.
const CYCLE = 28;
const SHORT_CYCLES: Record<string, number> = { 'Alliance Championship': 7, 'Swordland Showdown': 14 };
// Part of the fixed rotation. Other events have to be seen twice, 28 days apart, so that one-off specials are not repeated.
const ROTATION = new Set([
  'Alliance Brawl', 'Alliance Championship', 'Alliance Mobilization', 'Armament Competition', "Champion's Way", 'Golden Glaives', 'Hero Roulette',
  'Kingdom of Power', 'Officer Project', 'Sanctuary Battle', 'Strongest Governor', 'Swordland Showdown', 'Tri-Alliance Clash', 'Viking Vengeance',
]);
// Transfer windows were 42 or 56 days apart so far, so their date is never guessed.
const IRREGULAR = /transfer/i;
// The import began on 27 December 2026. These dates come from public event calendars and stop counting after 28 days.
const BEFORE_IMPORT: KingdomEvent[] = ([
  ['Strongest Governor', '2026-12-14', '2026-12-21'], ['Alliance Championship', '2026-12-21', '2026-12-28'],
  ['Alliance Mobilization', '2026-12-21', '2026-12-27'], ['Armament Competition', '2026-12-21', '2026-12-23'],
  ['Swordland Showdown', '2026-12-21', '2026-12-28'], ['Tri-Alliance Clash', '2026-12-21', '2026-12-27'],
  ['Sanctuary Battle', '2026-12-22', '2026-12-26'], ["Champion's Way", '2026-12-23', '2026-12-26'],
  ['Officer Project', '2026-12-23', '2026-12-25'], ['Armament Competition', '2026-12-25', '2026-12-27'],
] as const).map(([name, from, to]) => ({ name, starts_at: `${from}T00:00:00Z`, ends_at: `${to}T00:00:00Z` }));

// Future dates that follow from the last 28 days. A date from the source always replaces the expected one.
export function expectedEvents(known: KingdomEvent[], from: number, to: number, now: number): KingdomEvent[] {
  const past = [...known, ...BEFORE_IMPORT];
  const near = (list: KingdomEvent[], name: string, start: number) => list.some((e) => e.name === name && Math.abs(Date.parse(e.starts_at) - start) < 3 * DAY);
  const result: KingdomEvent[] = [];
  for (const { name, starts_at, ends_at } of past) {
    const start = Date.parse(starts_at);
    const length = Date.parse(ends_at) - start;
    if (start <= now - CYCLE * DAY || IRREGULAR.test(name)) continue;
    if (!ROTATION.has(name) && !near(known, name, start - CYCLE * DAY)) continue;
    const step = (SHORT_CYCLES[name] ?? CYCLE) * DAY;
    for (let at = start + Math.max(1, Math.floor((from - length - start) / step)) * step; at < to; at += step) {
      if (at <= now || at + length <= from || near(known, name, at) || near(result, name, at)) continue;
      result.push({ name, starts_at: new Date(at).toISOString(), ends_at: new Date(at + length).toISOString(), expected: true });
    }
  }
  return result;
}

// Every second Saturday from 12:00 to at most 17:00 UTC, in turn at home and in the KvK. The KvK one is a week after "Kingdom of Power" begins.
export function castleBattles(known: KingdomEvent[], from: number, to: number): KingdomEvent[] {
  const kvk = known.filter((e) => e.name === 'Kingdom of Power').map((e) => Date.parse(e.starts_at)).sort((a, b) => b - a)[0];
  if (kvk === undefined) return [];
  const first = kvk + 7 * DAY + 12 * HOUR;
  const result: KingdomEvent[] = [];
  for (let turn = Math.max(0, Math.floor((from - first) / (14 * DAY))); first + turn * 14 * DAY < to; turn++) {
    const at = first + turn * 14 * DAY;
    if (at + 5 * HOUR <= from) continue;
    result.push({ name: turn % 2 ? 'Castle Battle' : 'KvK Castle Battle', starts_at: new Date(at).toISOString(), ends_at: new Date(at + 5 * HOUR).toISOString(), expected: true });
  }
  return result;
}
