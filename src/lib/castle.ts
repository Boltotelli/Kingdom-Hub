import { type KingdomEvent } from './calendar.ts';

export type ReignKind = 'king' | 'supreme_king' | 'transfer_manager';
export interface Reign { kind: ReignKind; alliance_tag: string | null; starts_at: string; status: string }
export interface Member { tag: string; joined_at: string; left_at: string | null }
export interface Share { tag: string; target: number; actual: number }

const isMember = (m: Member, at: number) => Date.parse(m.joined_at) <= at && (!m.left_at || Date.parse(m.left_at) > at);

// While an alliance of the rotation rules, every alliance of the rotation is owed the same part of that time.
// Kinds are never mixed. Time before somebody joined, and time under a ruler from outside, counts for nobody.
export function fairness(kind: ReignKind, reigns: Reign[], members: Member[], until: number): Share[] {
  const shares = new Map<string, Share>(members.map(({ tag }) => [tag, { tag, target: 0, actual: 0 }]));
  const line = reigns.filter((r) => r.status === 'confirmed').map((r) => ({ ...r, at: Date.parse(r.starts_at) })).sort((a, b) => a.at - b.at);
  const changes = members.flatMap((m) => [Date.parse(m.joined_at), ...(m.left_at ? [Date.parse(m.left_at)] : [])]);
  line.forEach((reign, i) => {
    const end = Math.min(line[i + 1]?.at ?? until, until);
    if (reign.kind !== kind || end <= reign.at) return;
    const cuts = [...new Set([reign.at, ...changes.filter((c) => c > reign.at && c < end), end])].sort((a, b) => a - b);
    for (let c = 0; c + 1 < cuts.length; c++) {
      const present = [...new Set(members.filter((m) => isMember(m, cuts[c]!)).map((m) => m.tag))];
      if (!present.some((tag) => tag === reign.alliance_tag)) continue;
      const length = cuts[c + 1]! - cuts[c]!;
      for (const tag of present) shares.get(tag)!.target += length / present.length;
      shares.get(reign.alliance_tag!)!.actual += length;
    }
  });
  return [...shares.values()].sort((a, b) => (b.target - b.actual) - (a.target - a.actual) || a.tag.localeCompare(b.tag));
}

export interface Turn { battle_at: string; kind: ReignKind; proposal: string; planned: string | null; note: string | null }

// Plays the next castle battles through. Each goes to the alliance with the largest deficit, and counts as ruled for the following one.
export function nextTurns(battles: KingdomEvent[], reigns: Reign[], members: Member[], plans: { battle_at: string; tag: string; note: string | null }[]): Turn[] {
  const played = [...reigns];
  const turns: Turn[] = [];
  for (const battle of battles) {
    const at = Date.parse(battle.starts_at);
    const kind: ReignKind = battle.name.startsWith('KvK') ? 'supreme_king' : 'king';
    const present = new Set(members.filter((m) => isMember(m, at)).map((m) => m.tag));
    if (!present.size) continue;
    // Equal accounts: whoever has waited longest since the last reign of this kind goes first.
    const last = (tag: string) => Math.max(0, ...played.filter((r) => r.kind === kind && r.status === 'confirmed' && r.alliance_tag === tag).map((r) => Date.parse(r.starts_at)));
    const proposal = fairness(kind, played, members, at).filter((s) => present.has(s.tag))
      .sort((a, b) => Math.round((b.target - b.actual - a.target + a.actual) / 60_000) || last(a.tag) - last(b.tag) || a.tag.localeCompare(b.tag))[0]!.tag;
    const plan = plans.find((p) => Date.parse(p.battle_at) === at);
    turns.push({ battle_at: battle.starts_at, kind, proposal, planned: plan?.tag ?? null, note: plan?.note ?? null });
    played.push({ kind, alliance_tag: plan?.tag ?? proposal, starts_at: battle.starts_at, status: 'confirmed' });
  }
  return turns;
}
