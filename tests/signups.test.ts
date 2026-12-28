import assert from 'node:assert/strict';
import { test } from 'node:test';
import { constructionPoints, levelName, levelsFit, levelsFor } from '../src/lib/construction.ts';
import { byAlliance, cleanPlan, compareSignups, members, teams, tierTooHigh, usualTier, type TyrantSignup } from '../src/lib/fdt.ts';
import { allocate, ranking, slotRanges, type Signup } from '../src/lib/kvkministers.ts';

// Expected values come from running the original calculation of Kingdom 1044 with the same input.
test('construction points are those of the survey of Kingdom 1044', () => {
  const cases: [number, Parameters<typeof constructionPoints>[1], Parameters<typeof constructionPoints>[2]][] = [
    [70, { truegold: 5000, tempered: 300, speedups: 90 }, { barracks: 65, range: 65, stable: 65 }],
    [57, { truegold: 2000, tempered: 100, speedups: 40, speed: 92.5 }, {}],
    [30, { truegold: 900, tempered: 0, speedups: 12.5 }, {}],
    [70, { truegold: 5000, tempered: 300, speedups: 90 }, {}],
  ];
  assert.deepEqual(cases.map((c) => constructionPoints(...c)), [8491020,7013740,804000,0]);
});

test('building levels', () => {
  assert.deepEqual([30, 33, 35, 42, 70].map(levelName), ['30', '30', 'TG1', 'TG2-2', 'TG8']);
  assert.equal(levelsFit(70, { command_center: 70, embassy: 50 }), false);
  assert.equal(constructionPoints(70, { truegold: 1, tempered: 0, speedups: 0 }, { command_center: 70, embassy: 50 }), null);
  assert.equal(Math.max(...levelsFor('barracks', 69)), 65);
});

const signup = (player_id: number, speedups: number, slots: number[], created_at = '2027-01-01'): Signup =>
  ({ day: 4, player_id, player_name: `P${player_id}`, alliance_tag: null, town_center: 70, amounts: { speedups }, slots, created_at });

test('the highest score chooses first and gets the earliest free time', () => {
  const ranked = ranking([signup(1, 10, [5, 6]), signup(2, 30, [6, 5]), signup(3, 20, [5]), signup(4, 10, [5, 6, 9], '2026-12-31')]);
  assert.deepEqual(ranked.map((r) => r.player_id), [2, 3, 4, 1]);
  assert.deepEqual(allocate(ranked), [{ slot: 5, player_id: 2 }, { slot: 6, player_id: 4 }]);
  // A place that got free goes to the waiting list, everybody else keeps theirs.
  assert.deepEqual(allocate(ranked, [{ slot: 6, player_id: 2 }]), [{ slot: 5, player_id: 3 }, { slot: 6, player_id: 2 }, { slot: 9, player_id: 4 }]);
});

test('times next to each other are one range', () => assert.equal(slotRanges([47, 4, 6, 5, 10]), '02:00–03:30, 05:00–05:30, 23:30–00:00'));

const tyrant = (player_id: number, more: Partial<TyrantSignup> = {}): TyrantSignup => ({
  player_id, player_name: `P${player_id}`, alliance_tag: 'BDB', town_center: 70, mystic_score: 10, infantry: 'tg8_t10', cavalry: 'tg8_t10', archers: 'tg8_t10',
  availability: 'full', voice: true, created_at: '', ...more,
});

test('tyrant sign-ups: voice chat, then troops, then Mystic Trial', () => {
  const list = [tyrant(1, { voice: false, infantry: 'tg8_t11' }), tyrant(2, { mystic_score: 20 }), tyrant(3, { archers: 'tg8_t11' }), tyrant(4, { mystic_score: null })];
  assert.deepEqual(list.sort(compareSignups).map((s) => s.player_id), [3, 2, 4, 1]);
  assert.deepEqual([usualTier(33), usualTier(52), usualTier(null)], ['t10', 'tg4_t10', '']);
  assert.deepEqual([tierTooHigh('tg8_t10', 69), tierTooHigh('tg8_t11', 70), tierTooHigh('t10', 20)], [true, false, false]);
});

test('tyrant plan: joiners follow a lead of their own legion', () => {
  const plan = cleanPlan({ players: {
    1: { legion: 1, role: 'palace', boost: '12 UTC', heroes: 'x' }, 2: { legion: 1, role: 'joiner', lead: 1, heroes: 'Amane' },
    3: { legion: 2, role: 'joiner', lead: 1 }, 4: { legion: 1, role: 'captain', lead: 1 }, 5: { legion: 1 }, 6: { legion: 1, role: 'squad' },
  } });
  assert.deepEqual([plan.players[1], plan.players[3], plan.players[4]], [{ legion: 1, role: 'palace', boost: '12 UTC' }, { legion: 2, role: 'joiner' }, { legion: 1, role: 'captain' }]);
  const all = members(plan, [1, 2, 3, 4, 5].map((id) => tyrant(id, { alliance_tag: id < 3 ? 'GER' : 'BDB' })));
  const one = teams(all, 1);
  assert.deepEqual([one.size, one.palace[0]!.joiners.length, one.captains.length, one.idle.length, one.squad.length, teams(all, 2).lost.length], [4, 1, 1, 1, 0, 1]);
  assert.deepEqual(byAlliance(all).map((g) => [g.tag, g.members.length]), [['BDB', 3], ['GER', 2]]);
});
