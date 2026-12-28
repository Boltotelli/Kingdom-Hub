import assert from 'node:assert/strict';
import { test } from 'node:test';
import { castleBattles, conflicts, DAY, expectedEvents, kvkPhase, occurrences, weekStart, type Series } from '../src/lib/calendar.ts';
import { parseEvents, parseKingdom } from '../src/lib/mightpulse.ts';

const at = (text: string) => Date.parse(`${text}:00Z`);
const series = (over: Partial<Series> = {}): Series => ({
  id: 1, alliance_id: 'a', kind: 'bear_trap', title: null, slot: 1, round: null, starts_at: '2026-12-01T20:00:00+00:00', duration_minutes: 30, every_days: 2, ends_at: null, ...over,
});
const monday = at('2026-12-28T00:00');
const starts = (list: { start: number }[]) => list.map((o) => new Date(o.start).toISOString().slice(0, 16));

test('weeks start on Monday 00:00 UTC', () => {
  assert.equal(weekStart(monday), monday);
  assert.equal(weekStart(monday - 1), monday - 7 * DAY);
  assert.equal(weekStart(at('2027-01-03T23:59')), monday);
});

test('a series repeats on its own rhythm and stops at its end', () => {
  assert.deepEqual(starts(occurrences([series()], [], monday, monday + 7 * DAY)), ['2026-12-29T20:00', '2026-12-31T20:00', '2027-01-02T20:00']);
  assert.deepEqual(starts(occurrences([series({ ends_at: '2026-12-31T00:00:00Z' })], [], monday, monday + 7 * DAY)), ['2026-12-29T20:00']);
  assert.equal(occurrences([series({ starts_at: '2027-02-01T00:00:00Z' })], [], monday, monday + 7 * DAY).length, 0);
  assert.equal(occurrences([series({ every_days: null, starts_at: '2026-12-27T23:45:00Z' })], [], monday, monday + 7 * DAY).length, 1);
});

test('one changed date leaves the others alone', () => {
  const changes = [
    { series_id: 1, occurrence: '2026-12-29T20:00:00+00:00', new_start: '2026-12-30T21:00:00+00:00' },
    { series_id: 1, occurrence: '2026-12-31T20:00:00+00:00', new_start: null },
    { series_id: 1, occurrence: '2027-01-04T20:00:00+00:00', new_start: '2027-01-03T10:00:00+00:00' },
  ];
  const list = occurrences([series()], changes, monday, monday + 7 * DAY);
  assert.deepEqual(starts(list), ['2026-12-30T21:00', '2026-12-31T20:00', '2027-01-02T20:00', '2027-01-03T10:00']);
  assert.deepEqual(list.map((o) => [o.moved, o.cancelled]), [[true, false], [false, true], [false, false], [true, false]]);
});

test('overlaps count only between alliances, not at the edges', () => {
  const list = (over: Partial<Series>) => occurrences([series(), series({ id: 2, alliance_id: 'b', ...over })], [], monday, monday + 2 * DAY);
  assert.equal(conflicts(list({ starts_at: '2026-12-01T20:15:00Z' })).size, 2);
  assert.equal(conflicts(list({ starts_at: '2026-12-01T20:30:00Z' })).size, 0);
  assert.equal(conflicts(list({ alliance_id: 'a' })).size, 0);
});

test('KvK phases', () => {
  const phase = (now: string) => { const p = kvkPhase('2026-12-28T00:00:00Z', at(now)); return [p?.phase, new Date(p!.until).toISOString().slice(0, 16)]; };
  assert.deepEqual(phase('2026-12-27T00:00'), ['before', '2026-12-28T00:00']);
  assert.deepEqual(phase('2026-12-28T00:00'), ['prep', '2027-01-02T10:00']);
  assert.deepEqual(phase('2027-01-03T00:00'), ['battle', '2027-01-05T00:00']);
  assert.deepEqual(phase('2027-01-10T00:00'), ['before', '2027-01-25T00:00']);
  assert.equal(kvkPhase(null, 0), null);
});

test('king, opponent and events from the source', () => {
  const body = { kid: 1129, king: { uid: 5, nick_name: 'Anna', alliance_abbr: 'SSS', role: 'King' }, throne: { kings: [{ uid: 5, appointed_at: 1797690742 }] },
    kvk_matchup: { war_start: '2026-12-28', opponent: { kid: 1304 } } };
  assert.deepEqual(parseKingdom(body, 1129), { king_name: 'Anna', king_alliance: 'SSS', king_role: 'King', king_since: new Date(1797690742_000).toISOString(), kvk_opponent: 1304, kvk_prep_start: '2026-12-28T00:00:00Z' });
  assert.equal(parseKingdom({ kid: 1129 }, 1129).king_name, null);
  assert.throws(() => parseKingdom(body, 1044));
  const event = { id: 5, name: 'Sanctuary Battle', begin_ts: 1798502400, end_ts: 1798848000 };
  assert.equal(parseEvents({ categories: [{ name: 'Deals', events: [event] }, { name: 'Events', events: [event, { id: 6 }] }] }).length, 1);
  assert.throws(() => parseEvents({ categories: [] }));
});

test('kingdom events return in their cycle until the source lists them', () => {
  const now = at('2027-02-10T12:00');
  const event = (name: string, start: string, days = 2) => ({ name, starts_at: `${start}T00:00:00Z`, ends_at: new Date(at(`${start}T00:00`) + days * DAY).toISOString() });
  const known = [
    event('Kingdom of Power', '2027-01-23', 10), event('Officer Project', '2027-02-01'), event('Officer Project', '2027-02-05'),
    event('Alliance Championship', '2027-02-08', 7), event('Special', '2027-02-09'), event('Seen twice', '2027-01-10'), event('Seen twice', '2027-02-07'),
    event('Kingdom Transfer', '2027-02-08', 7), event('Hero Roulette', '2027-01-15'), event('Hero Roulette', '2027-02-13'),
  ];
  const names = (from: string, days: number) => expectedEvents(known, at(`${from}T00:00`), at(`${from}T00:00`) + days * DAY, now)
    .map((e) => `${e.name} ${e.starts_at.slice(5, 10)}`).sort();
  assert.deepEqual(names('2027-02-08', 7), []); // Hero Roulette is already listed for the 13th.
  assert.deepEqual(names('2027-02-22', 7), ['Alliance Championship 02-22', 'Kingdom of Power 02-20']);
  assert.deepEqual(names('2027-03-01', 7), ['Alliance Championship 03-01', 'Kingdom of Power 02-20', 'Officer Project 03-01', 'Officer Project 03-05', 'Seen twice 03-07']);
  assert.deepEqual(names('2027-03-29', 7).filter((n) => n.startsWith('Officer')), ['Officer Project 03-29', 'Officer Project 04-02']);
});

test('castle battles take turns every second Saturday', () => {
  const known = [{ name: 'Kingdom of Power', starts_at: '2026-12-26T00:00:00+00:00', ends_at: '2027-01-05T00:00:00+00:00' }];
  assert.deepEqual(castleBattles(known, at('2026-12-21T00:00'), at('2027-02-15T00:00')).map((e) => `${e.name} ${e.starts_at.slice(0, 16)}`), [
    'KvK Castle Battle 2027-01-02T12:00', 'Castle Battle 2027-01-16T12:00', 'KvK Castle Battle 2027-01-30T12:00', 'Castle Battle 2027-02-13T12:00',
  ]);
  assert.equal(castleBattles(known, at('2027-01-16T00:00'), at('2027-01-17T00:00')).length, 1);
  assert.deepEqual(castleBattles([], monday, monday + 7 * DAY), []);
});
