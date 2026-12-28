import { constructionPoints, BUILDINGS } from './construction.ts';

export type MinisterDay = 1 | 2 | 4;
export interface Signup {
  day: MinisterDay; player_id: number; player_name: string; alliance_tag: string | null; town_center: number | null;
  amounts: Record<string, number>; slots: number[]; created_at: string;
}
export interface Place { slot: number; player_id: number }
export interface Ranked extends Signup { score: number; more: number }

export const slotTime = (slot: number) => `${String(Math.floor(slot / 2) % 24).padStart(2, '0')}:${slot % 2 ? '30' : '00'}`;

// Neighbouring slots as one time: [4, 5, 6] is 02:00–03:30.
export function slotRanges(slots: number[]): string {
  const ranges: [number, number][] = [];
  for (const slot of [...slots].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && last[1] === slot) last[1]++; else ranges.push([slot, slot + 1]);
  }
  return ranges.map(([from, to]) => `${slotTime(from)}–${slotTime(to)}`).join(', ');
}

// Day 1 counts the points somebody can make, the other days their speedups in days. Truegold Dust decides a tie on day 2.
export function score({ day, amounts, town_center }: Pick<Signup, 'day' | 'amounts' | 'town_center'>): number {
  if (day !== 1) return amounts.speedups ?? 0;
  const known = Object.fromEntries(BUILDINGS.filter((b) => amounts[b] !== undefined).map((b) => [b, amounts[b]]));
  return constructionPoints(town_center ?? 0, { truegold: amounts.truegold ?? 0, tempered: amounts.tempered ?? 0, speedups: amounts.speedups ?? 0, speed: amounts.speed }, known) ?? 0;
}

// The highest score chooses first. Then whoever signed up earlier.
export const ranking = (signups: Signup[]): Ranked[] => signups.map((s) => ({ ...s, score: score(s), more: s.amounts.dust ?? 0 }))
  .sort((a, b) => b.score - a.score || b.more - a.more || a.created_at.localeCompare(b.created_at) || a.player_id - b.player_id);

// One after the other gets the earliest of their times that is still free. Places in `fixed` stay as they are,
// so free slots go to the waiting list without moving anybody.
export function allocate(ranked: Ranked[], fixed: Place[] = []): Place[] {
  const plan = [...fixed];
  for (const { player_id, slots } of ranked) {
    if (plan.some((p) => p.player_id === player_id)) continue;
    const slot = [...slots].sort((a, b) => a - b).find((s) => !plan.some((p) => p.slot === s));
    if (slot !== undefined) plan.push({ slot, player_id });
  }
  return plan.sort((a, b) => a.slot - b.slot);
}
