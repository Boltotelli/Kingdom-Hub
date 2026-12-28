// The planner for the Flamedragon Tyrant, with the rules of the planner of Kingdom 1044.
export const TIERS = ['tg8_t11', 'tg8_t10', 'tg7_t11', 'tg7_t10', 'tg6_t11', 'tg6_t10', 'tg5_t10', 'tg4_t10', 'tg3_t10', 'tg2_t10', 'tg1_t10', 't10'];
export const TROOPS = ['infantry', 'cavalry', 'archers'] as const;
export const AVAILABILITY = ['full', 'most', 'some'] as const;
export const ROLES = ['palace', 'aerie', 'joiner', 'captain', 'squad'] as const;
export const LEGION_SIZE = 60;
export const NOTES_MAX = 4000;
export type Availability = (typeof AVAILABILITY)[number];
export type TyrantRole = (typeof ROLES)[number];
export type Legion = 1 | 2;

export interface TyrantSignup {
  player_id: number; player_name: string; alliance_tag: string | null; town_center: number | null; mystic_score: number | null;
  infantry: string; cavalry: string; archers: string; availability: Availability; voice: boolean; created_at: string;
}
export interface Entry { legion: Legion; role?: TyrantRole; lead?: number; heroes?: string; boost?: string }
export interface Plan { legions: [string, string]; notes: string; players: Record<string, Entry> }
export interface Member extends Entry { id: number; name: string; tag: string | null; voice: boolean }

export const tierName = (tier: string) => tier.toUpperCase().replace('_', ' ');
const truegold = (townCenter: number) => (townCenter < 35 ? 0 : Math.floor((townCenter - 30) / 5));
export function usualTier(townCenter: number | null) {
  if (townCenter === null) return '';
  const level = Math.min(truegold(townCenter), 8);
  return level ? `tg${level}_t10` : 't10';
}
// Nobody has troops above their Town Center, so this is worth a second look.
export const tierTooHigh = (tier: string, townCenter: number | null) => townCenter !== null && Number(/^tg(\d)/.exec(tier)?.[1] ?? 0) > truegold(townCenter);

// Voice chat first, then the best troops, second best, third best, then the Mystic Trial score.
export function compareSignups(a: TyrantSignup, b: TyrantSignup) {
  const ranks = (s: TyrantSignup) => TROOPS.map((troop) => TIERS.indexOf(s[troop])).sort((x, y) => x - y);
  const [x, y] = [ranks(a), ranks(b)];
  return Number(b.voice) - Number(a.voice) || x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!
    || (b.mystic_score ?? -1) - (a.mystic_score ?? -1) || a.player_name.localeCompare(b.player_name) || a.player_id - b.player_id;
}

const isLead = (entry?: Entry) => entry?.role === 'palace' || entry?.role === 'aerie';

// Keeps only what fits together: joiners follow a lead of their own legion, and only leads have a pet boost.
export function cleanPlan(input: Partial<Plan> | null): Plan {
  const players: Plan['players'] = {};
  for (const [id, e] of Object.entries(input?.players ?? {})) {
    const lead = e.lead === undefined ? undefined : input!.players![e.lead];
    players[id] = {
      legion: e.legion, ...(e.role && { role: e.role }),
      ...(e.role === 'joiner' && lead && isLead(lead) && lead.legion === e.legion && { lead: e.lead }),
      ...(e.role === 'joiner' && e.heroes && { heroes: e.heroes.slice(0, 40) }), ...(isLead(e) && e.boost && { boost: e.boost.slice(0, 20) }),
    };
  }
  return { legions: [input?.legions?.[0] ?? '', input?.legions?.[1] ?? ''], notes: (input?.notes ?? '').slice(0, NOTES_MAX), players };
}

export const legionName = (plan: Plan, legion: Legion) => plan.legions[legion - 1] || `Legion ${legion}`;
export const followers = (plan: Plan, lead: number) => Object.values(plan.players).filter((e) => e.lead === lead).length;

// Everybody in the plan who is still signed up, in the order of the sign-ups.
export const members = (plan: Plan, signups: TyrantSignup[]): Member[] => [...signups].sort(compareSignups).filter((s) => plan.players[s.player_id])
  .map((s) => ({ ...plan.players[s.player_id]!, id: s.player_id, name: s.player_name, tag: s.alliance_tag, voice: s.voice }));

export function teams(all: Member[], legion: Legion) {
  const own = all.filter((m) => m.legion === legion);
  const role = (name: TyrantRole) => own.filter((m) => m.role === name);
  const led = (name: TyrantRole) => role(name).map((lead) => ({ lead, joiners: role('joiner').filter((m) => m.lead === lead.id) }));
  const palace = led('palace'), aerie = led('aerie');
  const placed = new Set([...palace, ...aerie].map((t) => t.lead.id));
  return {
    size: own.length, palace, aerie, captains: role('captain'), squad: role('squad'),
    lost: role('joiner').filter((m) => m.lead === undefined || !placed.has(m.lead)), idle: own.filter((m) => !m.role),
  };
}

// The biggest alliance first.
export function byAlliance(all: Member[]) {
  const tags = [...new Set(all.map((m) => m.tag))];
  return tags.map((tag) => ({ tag, members: all.filter((m) => m.tag === tag) })).sort((a, b) => b.members.length - a.members.length || (a.tag ?? '').localeCompare(b.tag ?? ''));
}
