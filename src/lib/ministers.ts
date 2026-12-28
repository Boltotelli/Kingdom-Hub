import type { Occurrence, Series } from './calendar.ts';

export type Role = 'field_commander' | 'marshal' | 'interior';
export const ROLES: Role[] = ['field_commander', 'marshal', 'interior'];
export interface Booking { role: Role; starts_at: string; ends_at: string }

// The order of the existing minister bot: SSL L1, SSL L2, then Swordland and Tri-Alliance L1, both L2, bear traps last.
function tier({ kind, slot }: Series) {
  if (kind === 'summit_league') return slot === 1 ? 1 : 2;
  if (kind === 'swordland' || kind === 'tri_alliance') return slot === 1 ? 3 : 4;
  return kind === 'bear_trap' ? 5 : null;
}

// A draw that nobody has to store: it looks random, but everybody gets the same result for the same events.
function lot(text: string) {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b) >>> 0;
  return (hash ^ (hash >>> 16)) >>> 0;
}

// Hands out the ministers by priority, also across events that only overlap partly. A minister is free again exactly at the end.
// Give it a day more than you show on both sides, so that overlaps at the edges are seen.
export function allocate(occurrences: Occurrence[], bookings: Booking[]): Map<Occurrence, Role[]> {
  const taken: { role: Role; start: number; end: number }[] = bookings.map((b) => ({ role: b.role, start: Date.parse(b.starts_at), end: Date.parse(b.ends_at) }));
  const result = new Map<Occurrence, Role[]>();
  const events = occurrences.filter((o) => !o.cancelled && tier(o.series) !== null);
  for (const event of events) result.set(event, []);
  const take = (o: Occurrence, role: Role) => {
    if (taken.some((t) => t.role === role && t.start < o.end && t.end > o.start)) return false;
    taken.push({ role, start: o.start, end: o.end });
    result.get(o)!.push(role);
    return true;
  };
  // The Minister of Interior belongs to the marshal, and only Swordland and the Summit League need one.
  const marshal = (o: Occurrence) => {
    if (!take(o, 'marshal')) return false;
    if (o.series.kind === 'swordland' || o.series.kind === 'summit_league') take(o, 'interior');
    return true;
  };
  for (let level = 1; level <= 5; level++) {
    const own = events.filter((o) => tier(o.series) === level);
    for (const start of [...new Set(own.map((o) => o.start))].sort((a, b) => a - b)) {
      const name = (o: Occurrence) => `${o.start}/${level}/${o.series.alliance_id}/${o.series.kind}/${o.series.slot}`;
      const group = own.filter((o) => o.start === start).sort((a, b) => lot(name(a)) - lot(name(b)) || name(a).localeCompare(name(b)));
      if (level === 5) for (const o of group) { take(o, 'field_commander'); take(o, 'marshal'); }
      else {
        // Equal legions first get one package each. A legion that is alone gets both.
        for (const o of group) if (!take(o, 'field_commander')) marshal(o);
        if (group.length === 1 && !result.get(group[0]!)!.includes('marshal')) marshal(group[0]!);
      }
    }
  }
  return result;
}
