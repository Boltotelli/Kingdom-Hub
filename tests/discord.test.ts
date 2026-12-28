import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, occurrences, type Series } from '../src/lib/calendar.ts';
import { banMessage, lawsMessage, ministersMessage, plain, weekMessage } from '../src/lib/discord.ts';
import { allocate } from '../src/lib/ministers.ts';

const monday = Date.parse('2027-01-04T00:00:00Z');
const tagOf = (id: string | null) => (id === 'a' ? 'BDB' : 'P_L');
const series = (id: number, alliance_id: string, kind: string, slot: number, starts_at: string, every_days: number | null): Series =>
  ({ id, alliance_id, kind, title: null, slot, round: null, starts_at, duration_minutes: kind === 'bear_trap' ? 30 : 60, every_days, ends_at: null });

test('names cannot format, mention or link', () => {
  assert.equal(plain('**x** [a](b)'), '\\*\\*x\\*\\* \\[a\\]\\(b\\)');
  assert.ok(!plain('@everyone https://evil.example').includes('@everyone') && !plain('https://evil.example').includes('://'));
  assert.deepEqual(lawsMessage(1129, []).allowed_mentions, { parse: [] });
});

test('laws: in order, over two parts if needed, an error instead of a cut', () => {
  const text = lawsMessage(1129, [{ number: 2, text: 'Second' }, { number: 1, text: 'First' }]).embeds[0]!.description;
  assert.equal(text, '**1.** First\n**2.** Second');
  const long = (count: number) => Array.from({ length: count }, (_, i) => ({ number: i + 1, text: 'x'.repeat(490) }));
  assert.equal(lawsMessage(1129, long(11)).embeds.length, 2);
  assert.throws(() => lawsMessage(1129, long(13)), /too_long/);
});

test('ban: player or alliance, with laws and time', () => {
  const ban = { kind: 'minister_ban', player_id: 5, player_name: 'Anna', alliance_tag: 'BDB', reason: 'Attack', decided_by: 'NAP', starts_at: '2027-01-01T10:00:00+00:00', ends_at: null, laws: [3, 1] };
  assert.deepEqual(banMessage(ban).embeds[0]!.description.split('\n'), ['**Anna [BDB], ID 5**', 'Attack', 'NAP laws: 1, 3', 'From 1 January 2027, 10:00 UTC without an end', 'Decided by NAP']);
  assert.match(banMessage({ ...ban, player_id: null, ends_at: '2027-01-02T00:00:00Z', laws: [] }).embeds[0]!.description, /^\*\*Alliance BDB\*\*\nAttack\nFrom .* until 2 January 2027, 00:00 UTC\n/);
});

test('week: shared lines, cancelled dates left out, kingdom events with days', () => {
  const list = [series(1, 'a', 'bear_trap', 1, '2027-01-04T19:00:00Z', 2), series(2, 'b', 'bear_trap', 1, '2027-01-04T19:00:00Z', 2)];
  const dates = occurrences(list, [{ series_id: 2, occurrence: '2027-01-06T19:00:00Z', new_start: null }], monday, monday + 7 * DAY);
  const [events, days] = weekMessage(monday, dates, [{ name: 'Alliance Brawl', starts_at: '2027-01-02T00:00:00Z', ends_at: '2027-01-06T00:00:00Z', expected: true }], tagOf).embeds;
  assert.equal(events!.title, 'Week of 4 January');
  assert.equal(events!.description, 'Mon to Tue: Alliance Brawl (expected)');
  assert.deepEqual(days!.description.split('\n').slice(0, 5), ['**Monday 4 January**', '19:00 Bear Trap 1: BDB, P\\_L', '', '**Wednesday 6 January**', '19:00 Bear Trap 1: BDB']);
});

test('ministers: confirmed names, open ones, bookings', () => {
  const dates = occurrences([series(1, 'a', 'swordland', 1, '2027-01-05T12:00:00Z', null)], [], monday, monday + 7 * DAY);
  const bookings = [{ role: 'interior' as const, title: 'Special', player_name: 'Cem', starts_at: '2027-01-05T12:30:00Z', ends_at: '2027-01-05T13:00:00Z' }];
  const entries = [{ alliance_id: 'a', kind: 'swordland', slot: 1, occurrence: '2027-01-05T12:00:00+00:00', role: 'marshal' as const, player_name: 'Ben' }];
  const result = ministersMessage(allocate(dates, bookings), entries, bookings, tagOf, monday, monday + 7 * DAY);
  assert.equal(result.embeds[1]!.description, '12:00 BDB Swordland Showdown, Legion 1\n- Field Commander: open\n- Marshal: **Ben**\nSpecial, until 5 January 2027, 13:00 UTC\n- Minister of Interior: **Cem**');
  assert.equal(ministersMessage(new Map(), [], [], tagOf, monday, monday + DAY).embeds.length, 1);
});
