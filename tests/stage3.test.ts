import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY } from '../src/lib/calendar.ts';
import { fairness, nextTurns, type Member, type Reign } from '../src/lib/castle.ts';
import { parseKvkPoints, parseReigns } from '../src/lib/mightpulse.ts';
import { kvkRanking, proposeOwners } from '../src/lib/ranking.ts';

const day = (n: number) => new Date(Date.UTC(2027, 0, 1) + n * DAY).toISOString();
const reign = (n: number, alliance_tag: string | null, kind: Reign['kind'] = 'king', status = 'confirmed'): Reign => ({ kind, alliance_tag, starts_at: day(n), status });
const member = (tag: string, from = 0, to: number | null = null): Member => ({ tag, joined_at: day(from), left_at: to === null ? null : day(to) });
const days = (list: { tag: string; target: number; actual: number }[]) => list.map((s) => `${s.tag} ${s.target / DAY}/${s.actual / DAY}`);

test('fairness shares the time of one kind among the members', () => {
  const members = [member('A'), member('B')];
  assert.deepEqual(days(fairness('king', [reign(0, 'A'), reign(10, 'B')], members, Date.parse(day(14)))), ['B 7/4', 'A 7/10']);
  // Another kind closes the reign and has its own account.
  assert.deepEqual(days(fairness('king', [reign(0, 'A'), reign(10, 'B', 'supreme_king')], members, Date.parse(day(14)))), ['B 5/0', 'A 5/10']);
  // Proposals, rulers from outside and time before joining do not count.
  assert.deepEqual(days(fairness('king', [reign(0, 'A', 'king', 'proposed'), reign(4, null)], members, Date.parse(day(14)))), ['A 0/0', 'B 0/0']);
  assert.deepEqual(days(fairness('king', [reign(0, 'A')], [member('A'), member('B', 6)], Date.parse(day(10)))), ['B 2/0', 'A 8/10']);
  assert.deepEqual(days(fairness('king', [reign(0, 'A')], [member('A'), member('B', 0, 6)], Date.parse(day(10)))), ['B 3/0', 'A 7/10']);
});

test('the next turns go to the largest deficit, plans come first', () => {
  const battle = (n: number, name = 'Castle Battle') => ({ name, starts_at: day(n), ends_at: day(n) });
  const members = [member('A'), member('B'), member('C')];
  const battles = [battle(14), battle(28, 'KvK Castle Battle'), battle(42)];
  const turns = nextTurns(battles, [reign(-50, 'B', 'supreme_king'), reign(0, 'A')], members, []);
  assert.deepEqual(turns.map((t) => `${t.kind} ${t.proposal}`), ['king B', 'supreme_king A', 'king C']);
  const planned = nextTurns(battles, [reign(0, 'A')], members, [{ battle_at: day(14).replace('.000Z', '+00:00'), tag: 'C', note: null }]);
  assert.deepEqual(planned.map((t) => t.planned ?? t.proposal), ['C', 'A', 'B']);
  assert.deepEqual(nextTurns(battles, [], [member('A', 20)], []).length, 2);
});

test('the KvK ranking uses exact scores and skips missing base values', () => {
  const row = (tag: string, points: number | null, base_power: number | null, base_members: number | null) => ({ tag, name: null, points, base_power, base_members, days: [] });
  const ranked = kvkRanking([row('A', 100, 1000, 10), row('B', 100, 500, 10), row('C', 900, 0, 5), row('D', 100, 500, 10)]);
  assert.deepEqual(ranked.map((r) => `${r.tag} ${r.rank}`), ['B 1', 'D 1', 'A 3', 'C null']);
  assert.ok(Math.abs(ranked[2]!.score! - 100 / (1000 ** 0.7 * 10 ** 0.3)) < 1e-9);
  assert.deepEqual([...proposeOwners([7, 8, 9], ['B', 'A'])], [[7, 'B'], [8, 'A'], [9, 'B']]);
});

test('kings and KvK points from the source', () => {
  const king = { nick_name: 'K', alliance_abbr: 'BDB', occupant_kid: 1129, throne_kid: 1129, high_king: false, appointed_at: 1797690742 };
  const reigns = parseReigns({ throne: { kings: [king, { ...king, occupant_kid: 1143, high_king: true }] } }, 1129);
  assert.deepEqual(reigns.map((r) => [r.kind, r.alliance_tag]), [['king', 'BDB'], ['supreme_king', null]]);
  const row = (kid: number, abbr: string, score: number) => ({ kid, abbr, score, name: abbr });
  const body = {
    kid: 1129, opponent: 1059, updated_at: '2026-12-05T09:55:21+00:00', day_schedule: [{ begin_ts: 1795996800 }],
    total: { alliance: [row(1129, 'PxL', 9), row(1059, 'HvK', 5), row(1129, 'pxl', 1)] }, days: [{ day: 2, alliance: [row(1129, 'PxL', 4)] }],
  };
  const { season, rows } = parseKvkPoints(body, 1129);
  assert.equal(season.starts_at, '2026-11-30T00:00:00.000Z');
  assert.deepEqual(rows.map((r) => [r.tag, r.points, r.days]), [['PxL', 9, [null, 4, null, null, null]], ['pxl', 1, [null, null, null, null, null]]]);
  assert.throws(() => parseKvkPoints({ kid: 1044 }, 1129));
});
