import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseOpponent } from '../src/lib/mightpulse.ts';

const START = '2026-12-28T00:00:00Z';
const begin_ts = Date.parse(START) / 1000;
const own = { kid: 1129, kvk_matchup: { us: { kid: 1129, gov_power: 40, kills: 7 }, opponent: { kid: 1304, gov_power: 38, kills: null } } };
const page = {
  kid: 1304, king: { nick_name: 'Hrc\u00a0Lord', alliance_abbr: 'TFS' },
  players: [{ uid: 1, fid: 11, nick_name: 'D\u00a0Power', power: 500, stove_lv: 70, alliance_abbr: 'LGN', kills: 5, last_active_at: 1798425011 }],
};
const ranks = {
  kid: 1304, captured_at: 1798416905.6,
  boards: {
    1: { rows: [{ aid: 7, abbr: 'LGN', name: 'LEGION', leader_name: 'Morph', member_count: 91, score: 900 }, { aid: 8, abbr: 'lgn', name: 'Small', score: 3 }] },
    2: { rows: [{ aid: 7, score: 44 }] }, 4: { rows: [{ uid: 1, score: 6 }, { uid: 2, score: 9 }] }, 9: { rows: [{ uid: 1, rank: 3, score: 300 }, { uid: 99, rank: 1, score: 1 }] }, 27: { rows: [] },
  },
};
const points = {
  kid: 1129, opponent: 1304, updated_at: '2026-12-28T12:00:00+00:00', day_schedule: [{ begin_ts }],
  total: {
    alliance: [{ aid: 7, kid: 1304, abbr: 'NEW', score: 30 }, { aid: 9, kid: 1304, abbr: null, score: 2 }, { aid: 5, kid: 1129, score: 20 }],
    personal: [{ uid: 1, kid: 1304, name: 'D Power', score: 12 }, { uid: 2, kid: 1304, name: 'New', power: 50, stove_lv: 60, score: 8 }, { uid: 3, kid: 1129, name: 'Ours', score: 99 }],
  },
};

test('the opponent joins page, leaderboards and points', () => {
  const o = parseOpponent(own, page, ranks, points, 1129, START);
  assert.deepEqual([o.kingdom_id, o.king_name, o.king_alliance], [1304, 'Hrc Lord', 'TFS']);
  // Alliances without a tag count for the total. A missing value is not compared.
  assert.deepEqual(o.compare, [{ field: 'points', ours: 20, theirs: 32 }, { field: 'gov_power', ours: 40, theirs: 38 }]);
  assert.deepEqual(o.alliances.map((a) => [a.tag, a.kills, a.points]), [['NEW', 44, 30], ['lgn', null, null]]);
  assert.deepEqual(o.players.map((p) => [p.name, p.id, p.power, p.kills, p.points]), [['D Power', 11, 500, 5, 12], ['New', null, 50, 9, 8]]);
  assert.deepEqual(o.players[0]!.strengths, { troops: { value: 300, rank: 3 } });
});

test('points of an earlier KvK are left out, other kingdoms are refused', () => {
  const old = parseOpponent(own, page, ranks, { ...points, day_schedule: [{ begin_ts: begin_ts - 28 * 86_400 }] }, 1129, START);
  assert.deepEqual([old.points_at, old.compare.length, old.players.length, old.players[0]!.points], [null, 1, 1, null]);
  assert.throws(() => parseOpponent(own, { ...page, kid: 1 }, ranks, points, 1129, START));
  assert.throws(() => parseOpponent(own, page, { kid: 1304, boards: {} }, points, 1129, START));
});
