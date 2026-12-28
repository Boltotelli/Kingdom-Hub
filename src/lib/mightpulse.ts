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
