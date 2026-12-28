import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conflicts, DAY, kvkPhase, occurrences, weekStart, type Series } from '../src/lib/calendar.ts';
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
