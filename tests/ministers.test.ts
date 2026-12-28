import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Occurrence } from '../src/lib/calendar.ts';
import { allocate } from '../src/lib/ministers.ts';

const at = (time: string) => Date.parse(`2027-01-10T${time}:00Z`);
let id = 0;
const event = (kind: string, slot: number, time: string, alliance = 'a', cancelled = false): Occurrence => {
  const minutes = kind === 'bear_trap' ? 30 : 60;
  const series = { id: ++id, alliance_id: alliance, kind, title: null, slot, round: null, starts_at: '', duration_minutes: minutes, every_days: null, ends_at: null };
  return { series, regular: at(time), start: at(time), end: at(time) + minutes * 60_000, moved: false, cancelled };
};
const ALL = ['field_commander', 'marshal', 'interior'];

test('a legion that is alone gets every minister it needs', () => {
  const ssl = event('summit_league', 1, '12:00'), tri = event('tri_alliance', 1, '14:00'), bear = event('bear_trap', 7, '16:00');
  const plan = allocate([bear, tri, ssl], []);
  assert.deepEqual([ssl, tri, bear].map((o) => plan.get(o)), [ALL, ['field_commander', 'marshal'], ['field_commander', 'marshal']]);
});

test('higher priority wins, also against an earlier event that overlaps', () => {
  const bear = event('bear_trap', 1, '11:45'), ssl = event('summit_league', 2, '12:00'), later = event('bear_trap', 2, '13:00');
  const plan = allocate([bear, ssl, later], []);
  assert.deepEqual(plan.get(bear), []);
  assert.deepEqual(plan.get(ssl), ALL);
  assert.equal(plan.get(later)!.length, 2); // Free again exactly at the end.
});

test('equal legions share: one field commander, one marshal with interior', () => {
  const group = ['a', 'b', 'c'].map((a) => event('swordland', 1, '12:00', a));
  const plan = allocate(group, []);
  assert.deepEqual(group.map((o) => plan.get(o)!.join()).sort(), ['', 'field_commander', 'marshal,interior']);
  assert.deepEqual(group.map((o) => allocate([...group].reverse(), []).get(o)), group.map((o) => plan.get(o)));
  // The draw does not always favour the same alliance.
  const winners = new Set(Array.from({ length: 24 }, (_, h) => {
    const pair = ['a', 'b'].map((a) => event('swordland', 1, `${String(h).padStart(2, '0')}:00`, a));
    return allocate(pair, []).get(pair[0]!)![0];
  }));
  assert.equal(winners.size, 2);
});

test('bookings come first, cancelled dates need nobody', () => {
  const ssl = event('summit_league', 1, '12:00'), gone = event('bear_trap', 1, '18:00', 'a', true);
  const plan = allocate([ssl, gone], [{ role: 'marshal', starts_at: '2027-01-10T12:30:00Z', ends_at: '2027-01-10T13:00:00Z' }]);
  assert.deepEqual(plan.get(ssl), ['field_commander']);
  assert.equal(plan.has(gone), false);
});
