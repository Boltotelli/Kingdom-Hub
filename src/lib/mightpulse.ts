// Turns MightPulse answers into the rows our database functions expect. Anything unexpected throws.

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null);
const time = (value: unknown) =>
  typeof value === 'number' && value > 1e9 && value < 1e11 ? new Date(value * 1000).toISOString() : null;

export function parseAllianceList(body: unknown) {
  const boards = isObject(body) && isObject(body.boards) ? body.boards : {};
  const rows = isObject(boards['1']) ? boards['1'].rows : null;
  if (!Array.isArray(rows)) throw new Error('Alliance list has an unknown format');
  // Tags are case sensitive, so PxL and pxl stay separate.
  const byTag = new Map<string, { tag: string; name: string; power: number | null; member_count: number | null }>();
  for (const row of rows) {
    const tag = isObject(row) && typeof row.abbr === 'string' ? row.abbr.trim() : '';
    if (!tag || byTag.has(tag)) continue;
    byTag.set(tag, { tag, name: String(row.name ?? tag), power: count(row.score), member_count: count(row.member_count) });
  }
  if (!byTag.size) throw new Error('Alliance list is empty');
  return [...byTag.values()];
}

export function parseRoster(body: unknown, kingdom: number, tag: string) {
  if (!isObject(body) || !isObject(body.alliance) || !Array.isArray(body.members)) throw new Error('Roster has an unknown format');
  const { alliance } = body;
  // The source may match tags loosely. A roster of pxl must never be stored as PxL.
  if (alliance.abbr !== tag || alliance.kid !== kingdom) throw new Error(`Roster belongs to ${alliance.kid}/${alliance.abbr}`);
  const observedAt = time(alliance.updated_at);
  if (!observedAt) throw new Error('Roster has no time stamp');
  const members = body.members.filter(isObject).map((member) => ({
    id: count(member.fid),
    name: String(member.nick_name ?? '').trim(),
    power: count(member.power),
    town_center: count(member.stove_lv),
    mystic_score: count(member.mystic_trial),
    last_active_at: time(member.last_active_at),
    power_changed_at: time(member.power_update_time),
    kingdom_id: member.kid,
  }));
  return { observedAt, expected: count(alliance.count) ?? count(body.member_count), members };
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

export function parseKingdom(body: unknown, kingdom: number) {
  if (!isObject(body) || body.kid !== kingdom) throw new Error('Kingdom has an unknown format');
  const king = isObject(body.king) ? body.king : {};
  const reigns = isObject(body.throne) && Array.isArray(body.throne.kings) ? body.throne.kings.filter(isObject) : [];
  const matchup = isObject(body.kvk_matchup) ? body.kvk_matchup : {};
  const start = typeof matchup.war_start === 'string' && /^\d{4}-\d\d-\d\d$/.test(matchup.war_start) ? matchup.war_start : null;
  return {
    king_name: text(king.nick_name),
    king_alliance: text(king.alliance_abbr),
    king_role: text(king.role),
    king_since: time(reigns.find((reign) => reign.uid === king.uid)?.appointed_at),
    kvk_opponent: isObject(matchup.opponent) ? count(matchup.opponent.kid) : null,
    kvk_prep_start: start && `${start}T00:00:00Z`,
  };
}

// Only real events: the other categories are shop offers and seasonal bonuses.
export function parseEvents(body: unknown) {
  if (!isObject(body) || !Array.isArray(body.categories)) throw new Error('Events have an unknown format');
  const events = body.categories.filter(isObject).filter((c) => c.name === 'Events')
    .flatMap((c) => (Array.isArray(c.events) ? c.events.filter(isObject) : []))
    .map((e) => ({ source_id: count(e.id), name: text(e.name), starts_at: time(e.begin_ts), ends_at: time(e.end_ts) }))
    .filter((e) => e.source_id !== null && e.name && e.starts_at && e.ends_at && e.starts_at < e.ends_at);
  if (!events.length) throw new Error('Event list is empty');
  return events;
}

// The next or running transfer window. Null while the source only guesses the date.
export function parseTransferWindow(body: unknown) {
  if (!isObject(body) || !isObject(body.event)) throw new Error('Transfer window has an unknown format');
  const { event } = body;
  if (event.confirmed !== true) return null;
  const row = { source_id: text(event.id), starts_at: time(event.start), invites_at: time(event.invites), opens_at: time(event.opens), ends_at: time(event.end) };
  if (!row.source_id || !row.starts_at || !row.ends_at || row.starts_at >= row.ends_at) throw new Error('Transfer window has no dates');
  return row;
}

export function parsePlayerKingdom(body: unknown, id: number) {
  const player = isObject(body) ? (isObject(body.player) ? body.player : body) : {};
  const answered = [isObject(body) ? body.governor_id : null, player.governor_id, player.fid].find((value) => value != null);
  if (Number(answered) !== id) throw new Error('Profile belongs to another player');
  return { id, kingdom_id: count(player.kid) || null, observed_at: time(player.detail_updated_at) ?? time(player.last_seen_at) };
}

// Everybody who took the throne of this kingdom. A ruler from another kingdom counts for none of our alliances.
export function parseReigns(body: unknown, kingdom: number) {
  const kings = isObject(body) && isObject(body.throne) && Array.isArray(body.throne.kings) ? body.throne.kings.filter(isObject) : [];
  return kings.filter((k) => k.throne_kid === kingdom && time(k.appointed_at)).map((k) => ({
    kind: k.high_king === true ? 'supreme_king' : 'king',
    alliance_tag: k.occupant_kid === kingdom ? text(k.alliance_abbr) : null,
    holder_name: text(k.nick_name)?.slice(0, 60) ?? null,
    starts_at: time(k.appointed_at),
  }));
}

// Points of our alliances in the preparation, in total and for each of the five days.
export function parseKvkPoints(body: unknown, kingdom: number) {
  if (!isObject(body) || body.kid !== kingdom || !Array.isArray(body.day_schedule) || !isObject(body.total)) throw new Error('KvK points have an unknown format');
  const starts_at = isObject(body.day_schedule[0]) ? time(body.day_schedule[0].begin_ts) : null;
  if (!starts_at) throw new Error('KvK points have no dates');
  const own = (list: unknown) => (Array.isArray(list) ? list.filter(isObject).filter((row) => row.kid === kingdom && text(row.abbr)) : []);
  const days = Array.isArray(body.days) ? body.days.filter(isObject) : [];
  const rows = own(body.total.alliance).map((row) => ({
    tag: text(row.abbr)!, name: text(row.name), points: count(row.score),
    days: [1, 2, 3, 4, 5].map((day) => count(own(days.find((d) => d.day === day)?.alliance).find((r) => r.abbr === row.abbr)?.score)),
  }));
  const updated = typeof body.updated_at === 'string' && !Number.isNaN(Date.parse(body.updated_at)) ? body.updated_at : null;
  return { season: { starts_at, opponent: count(body.opponent), updated_at: updated }, rows };
}

// Leaderboards of the game that say something about the strength of a player. Each one only lists the first 100.
const STRENGTH_BOARDS = { troops: 9, heroes: 8, hero_gear: 13, governor_gear: 14, charms: 15, pets: 16, masters: 29, research: 11, mystic_trial: 20 } as const;
export type Strength = keyof typeof STRENGTH_BOARDS;
export const STRENGTHS = Object.keys(STRENGTH_BOARDS) as Strength[];
const COMPARED = ['gov_power', 'troop_power', 'hero_total', 'kills', 'active_7d'] as const;
export type Compared = 'points' | (typeof COMPARED)[number];

export interface OpponentAlliance { tag: string; name: string | null; leader: string | null; members: number | null; power: number | null; kills: number | null; points: number | null }
export interface OpponentPlayer {
  uid: number; id: number | null; name: string; tag: string | null; power: number | null; kills: number | null; points: number | null;
  town_center: number | null; last_active_at: string | null; strengths: Partial<Record<Strength, { value: number; rank: number }>>;
}
export interface Opponent {
  kingdom_id: number; king_name: string | null; king_alliance: string | null; boards_at: string | null; points_at: string | null;
  compare: { field: Compared; ours: number; theirs: number }[]; alliances: OpponentAlliance[]; players: OpponentPlayer[];
}

// The strongest alliances and players of the other kingdom. Own page and points are the answers the import has loaded anyway.
export function parseOpponent(own: unknown, page: unknown, ranks: unknown, points: unknown, kingdom: number, prepStart: string): Opponent {
  const matchup = isObject(own) && isObject(own.kvk_matchup) ? own.kvk_matchup : {};
  const us = isObject(matchup.us) ? matchup.us : {};
  const them = isObject(matchup.opponent) ? matchup.opponent : {};
  const kid = count(them.kid);
  if (!kid || !isObject(page) || page.kid !== kid || !Array.isArray(page.players)) throw new Error('Opponent has an unknown format');
  if (!isObject(ranks) || ranks.kid !== kid || !isObject(ranks.boards)) throw new Error('Opponent leaderboards have an unknown format');
  const { boards } = ranks;
  const board = (type: number) => {
    const found = boards[type];
    return isObject(found) && Array.isArray(found.rows) ? found.rows.filter(isObject) : [];
  };
  const name = (value: unknown) => text(typeof value === 'string' ? value.replace(/\u00a0/g, ' ') : value);

  // Before the preparation the source still shows the points of the last KvK.
  const day = isObject(points) && Array.isArray(points.day_schedule) && isObject(points.day_schedule[0]) ? points.day_schedule[0] : {};
  const begun = time(day.begin_ts);
  const current = isObject(points) && points.kid === kingdom && points.opponent === kid && begun !== null && Date.parse(begun) === Date.parse(prepStart) && isObject(points.total);
  const total = current ? (points.total as Json) : {};
  const scores = (list: unknown) => (Array.isArray(list) ? list.filter(isObject) : []);
  const sum = (side: number) => scores(total.alliance).filter((r) => r.kid === side).reduce((all, r) => all + (count(r.score) ?? 0), 0);

  const kills = new Map(board(2).map((r) => [r.aid, count(r.score)]));
  const collected = new Map(scores(total.alliance).filter((r) => r.kid === kid).map((r) => [r.aid, r]));
  const alliances = board(1).filter((r) => text(r.abbr)).slice(0, 20).map((r) => ({
    // After a renaming the points already carry the new tag, the leaderboard of the day still the old one.
    tag: text(collected.get(r.aid)?.abbr) ?? text(r.abbr)!, name: name(r.name), leader: name(r.leader_name), members: count(r.member_count), power: count(r.score),
    kills: kills.get(r.aid) ?? null, points: count(collected.get(r.aid)?.score),
  }));
  if (!alliances.length) throw new Error('Opponent has no alliances');

  const players = new Map<number, OpponentPlayer>();
  // The page knows the 200 strongest. Whoever collects many points without being one of them is added.
  const personal = scores(total.personal).filter((r) => r.kid === kid);
  for (const r of [...page.players.filter(isObject), ...personal]) {
    const uid = count(r.uid);
    if (!uid || players.has(uid)) continue;
    players.set(uid, {
      uid, id: count(r.fid), name: name(r.nick_name) ?? name(r.name) ?? String(uid), tag: text(r.alliance_abbr), power: count(r.power), kills: count(r.kills),
      points: null, town_center: count(r.stove_lv), last_active_at: time(r.last_active_at), strengths: {},
    });
  }
  for (const r of personal) players.get(r.uid as number)!.points = count(r.score);
  for (const r of board(4)) {
    const player = players.get(r.uid as number);
    if (player) player.kills ??= count(r.score);
  }
  for (const key of STRENGTHS) {
    for (const r of board(STRENGTH_BOARDS[key])) {
      const [player, value, rank] = [players.get(r.uid as number), count(r.score), count(r.rank)];
      if (player && value !== null && rank !== null) player.strengths[key] = { value, rank };
    }
  }

  const compare: Opponent['compare'] = current ? [{ field: 'points', ours: sum(kingdom), theirs: sum(kid) }] : [];
  for (const field of COMPARED) {
    const [ours, theirs] = [count(us[field]), count(them[field])];
    if (us.kid === kingdom && ours !== null && theirs !== null) compare.push({ field, ours, theirs });
  }
  const king = isObject(page.king) ? page.king : {};
  return {
    kingdom_id: kid, king_name: name(king.nick_name), king_alliance: text(king.alliance_abbr), boards_at: time(ranks.captured_at),
    points_at: current && typeof points.updated_at === 'string' && !Number.isNaN(Date.parse(points.updated_at)) ? points.updated_at : null,
    compare, alliances, players: [...players.values()],
  };
}
