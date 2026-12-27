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
    last_active_at: time(member.last_active_at),
    power_changed_at: time(member.power_update_time),
    kingdom_id: member.kid,
  }));
  return { observedAt, expected: count(alliance.count) ?? count(body.member_count), members };
}
