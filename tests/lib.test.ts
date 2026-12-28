import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loginEmail, passwordProblem, USERNAME } from '../src/lib/credentials.ts';
import { toCsv } from '../src/lib/csv.ts';
import { parseAllianceList, parseRoster, parsePlayerKingdom, parseTransferWindow } from '../src/lib/mightpulse.ts';
import { activity, townCenter } from '../src/lib/players.ts';

const roster = (over: object = {}, member: object = {}) => ({
  alliance: { abbr: 'PxL', kid: 1129, count: 1, updated_at: 1798300000, ...over },
  members: [{ fid: 7, nick_name: ' Anna ', power: 5, stove_lv: 30, last_active_at: 1798300000, power_update_time: 0, kid: 1129, ...member }],
});

test('a roster becomes rows', () => {
  const { observedAt, expected, members } = parseRoster(roster(), 1129, 'PxL');
  assert.equal(expected, 1);
  assert.equal(observedAt, new Date(1798300000_000).toISOString());
  assert.deepEqual(members[0], { id: 7, name: 'Anna', power: 5, town_center: 30, mystic_score: null, last_active_at: observedAt, power_changed_at: null, kingdom_id: 1129 });
});

test('a roster of another alliance or kingdom is refused', () => {
  assert.throws(() => parseRoster(roster({ abbr: 'pxl' }), 1129, 'PxL'));
  assert.throws(() => parseRoster(roster({ kid: 1044 }), 1129, 'PxL'));
  assert.throws(() => parseRoster({ error: 'down' }, 1129, 'PxL'));
});

test('the alliance list keeps PxL and pxl apart', () => {
  const rows = [{ abbr: 'PxL', name: 'A', score: 2, member_count: 1 }, { abbr: 'pxl', name: 'B' }, { abbr: 'PxL', name: 'C' }];
  assert.deepEqual(parseAllianceList({ boards: { 1: { rows } } }).map((r) => r.name), ['A', 'B']);
  assert.throws(() => parseAllianceList({ boards: { 1: { rows: [] } } }));
});

test('usernames and passwords', () => {
  assert.ok(USERNAME.test('anna-1') && !USERNAME.test('An') && !USERNAME.test('a@b.de'));
  assert.equal(loginEmail(' Anna '), 'anna@accounts.kingdom-hub.invalid');
  assert.equal(passwordProblem('short', 'anna'), 'password_short');
  assert.equal(passwordProblem('xxANNAxxxxxx', 'anna'), 'password_has_username');
  assert.equal(passwordProblem('x'.repeat(73), 'anna'), 'password_long');
  assert.equal(passwordProblem('correct horse', 'anna'), null);
});

test('exported names cannot run as formulas', () => {
  assert.equal(toCsv([['=1+1', ' @x', 'a"b,c', -5, null]]), `\uFEFF'=1+1,' @x,"a""b,c",-5,\r\n`);
});

test('activity', () => {
  const now = Date.parse('2026-12-27T00:00:00Z');
  const player = (last: string | null, power: string | null) => ({ last_active_at: last, power_changed_at: power });
  assert.equal(activity(player(null, null), now), 'unknown');
  assert.equal(activity(player('2026-10-01T00:00:00Z', '2026-12-20T00:00:00+00:00'), now), 'active');
  assert.equal(activity(player('2026-10-01T00:00:00Z', null), now), 'inactive');
  assert.deepEqual([null, 12, 32, 35, 44].map(townCenter), ['–', '12', '30', 'TG1', 'TG2']);
});

test('the transfer window and the kingdom of a player', () => {
  const event = { id: '2027-01-03', start: 1798934400, invites: 1799193600, opens: 1799366400, end: 1799539200, confirmed: true };
  assert.equal(parseTransferWindow({ event })?.opens_at, '2027-01-08T00:00:00.000Z');
  assert.equal(parseTransferWindow({ event: { ...event, confirmed: false } }), null);
  assert.throws(() => parseTransferWindow({}));
  assert.deepEqual(parsePlayerKingdom({ governor_id: '7', player: { kid: 1304, detail_updated_at: 1798934400.5 } }, 7),
    { id: 7, kingdom_id: 1304, observed_at: '2027-01-03T00:00:00.500Z' });
  assert.throws(() => parsePlayerKingdom({ player: { fid: 8, kid: 1304 } }, 7));
  assert.throws(() => parsePlayerKingdom({ player: { kid: 1304 } }, 7));
});
