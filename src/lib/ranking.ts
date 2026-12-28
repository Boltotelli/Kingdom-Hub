export interface KvkResult { tag: string; name: string | null; base_power: number | null; base_members: number | null; points: number | null; days: (number | null)[] }

// The formula of kingdom 1044. Without valid base values there is no score.
export const kvkScore = (r: Pick<KvkResult, 'points' | 'base_power' | 'base_members'>) =>
  r.points !== null && r.base_power && r.base_members ? r.points / (r.base_power ** 0.7 * r.base_members ** 0.3) : null;

// Ranks come from the exact scores, not from the rounded ones on the screen. Equal scores share a rank.
export function kvkRanking<T extends KvkResult>(results: T[]) {
  const rows = results.map((r) => ({ ...r, score: kvkScore(r) }))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (b.points ?? 0) - (a.points ?? 0) || a.tag.localeCompare(b.tag));
  return rows.map((r) => ({ ...r, rank: r.score === null ? null : rows.findIndex((o) => o.score === r.score) + 1 }));
}

// The best alliance picks first, then the next one, and so on until every building has an owner.
export const proposeOwners = (buildings: number[], order: string[]) =>
  new Map(order.length ? buildings.map((id, i) => [id, order[i % order.length]!]) : []);
