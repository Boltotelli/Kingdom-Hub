// Writes the English messages of the Discord bot. Each result is the body of one message.
import { DAY, type KingdomEvent, type Occurrence, type Series } from './calendar.ts';
import { slotTime, type MinisterDay } from './kvkministers.ts';
import { ROLES, type Role } from './ministers.ts';

interface Embed { title?: string; description: string; color: number }
export interface Component { type: number; [key: string]: unknown }
export interface Message { embeds: Embed[]; components?: Component[]; allowed_mentions: { parse: [] } }
const BLUE = 0x173f66, RED = 0xa3312a, GOLD = 0xd9a227;

// Names and texts come from players. They must neither format the message nor open links. Mentions are switched off as well.
export const plain = (text: string) => text.replace(/[\\*_~`|>#[\]()<]/g, '\\$&').replace(/https?:\/\//gi, (m) => m.replace('//', '/\u200b/')).replace(/@/g, '@\u200b');

// Limits of Discord: 10 embeds, 4096 characters in one, 6000 in total. Nothing is ever cut off in silence.
function message(embeds: Embed[]): Message {
  const total = embeds.reduce((sum, e) => sum + (e.title?.length ?? 0) + e.description.length, 0);
  if (embeds.length > 10 || total > 6000 || embeds.some((e) => e.description.length > 4096)) throw new Error('too_long');
  return { embeds, allowed_mentions: { parse: [] } };
}

const day = (time: number) => new Date(time).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const clock = (time: number) => new Date(time).toISOString().slice(11, 16);
const date = (iso: string) => `${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}, ${iso.length > 10 ? clock(Date.parse(iso)) : '00:00'} UTC`;

export function lawsMessage(kingdom: number, laws: { number: number; text: string }[]): Message {
  const lines = [...laws].sort((a, b) => a.number - b.number).map((l) => `**${l.number}.** ${plain(l.text)}`);
  const parts: string[] = [''];
  for (const line of lines) {
    if (parts.at(-1)!.length + line.length + 1 > 4096) parts.push('');
    parts[parts.length - 1] += (parts.at(-1) ? '\n' : '') + line;
  }
  return message(parts.map((description, i) => ({ ...(i ? {} : { title: `NAP laws of Kingdom ${kingdom}` }), description: description || 'There are no NAP laws at the moment.', color: BLUE })));
}

export interface Ban { kind: string; player_id: number | null; player_name: string | null; alliance_tag: string | null; reason: string; decided_by: string; starts_at: string; ends_at: string | null; laws: number[] }
const BANS: Record<string, string> = { nap_exclusion: 'NAP exclusion', minister_ban: 'Minister ban', event_exclusion: 'Event exclusion' };

export function banMessage(ban: Ban): Message {
  const who = ban.player_id ? `${plain(ban.player_name ?? '?')}${ban.alliance_tag ? ` [${plain(ban.alliance_tag)}]` : ''}, ID ${ban.player_id}` : `Alliance ${plain(ban.alliance_tag ?? '?')}`;
  return message([{
    title: `New ban: ${BANS[ban.kind] ?? ban.kind}`, color: RED,
    description: [`**${who}**`, plain(ban.reason), ban.laws.length ? `NAP laws: ${[...ban.laws].sort((a, b) => a - b).join(', ')}` : null,
      `From ${date(ban.starts_at)} ${ban.ends_at ? `until ${date(ban.ends_at)}` : 'without an end'}`, `Decided by ${plain(ban.decided_by)}`].filter(Boolean).join('\n'),
  }]);
}

const KINDS: Record<string, string> = { bear_trap: 'Bear Trap', swordland: 'Swordland Showdown', summit_league: 'Swordland Summit League', tri_alliance: 'Tri-Alliance Clash' };
function eventName(s: Series) {
  if (s.kind === 'other') return plain(s.title ?? 'Event');
  return [s.kind === 'bear_trap' ? `Bear Trap ${s.slot}` : `${KINDS[s.kind]}, Legion ${s.slot}`, s.round, s.title && plain(s.title)].filter(Boolean).join(', ');
}

// Kingdom events first, then the dates of the alliances. Only dates that take place.
export function weekMessage(monday: number, occurrences: Occurrence[], events: KingdomEvent[], tagOf: (id: string | null) => string): Message {
  const until = (e: KingdomEvent) => Date.parse(e.ends_at) - 1;
  const running = [...new Set(events.map((e) => {
    const from = Math.max(Date.parse(e.starts_at), monday), to = Math.min(until(e), monday + 7 * DAY - 1);
    const short = (time: number) => day(time).split(',')[0]!.split(' ')[0]!.slice(0, 3);
    return `${short(from) === short(to) ? short(from) : `${short(from)} to ${short(to)}`}: ${plain(e.name)}${e.expected ? ' (expected)' : ''}`;
  }))];
  const days = Array.from({ length: 7 }, (_, i) => monday + i * DAY).map((at) => {
    // Alliances with the same event at the same time share a line.
    const lines = new Map<string, string[]>();
    for (const o of occurrences) {
      if (o.cancelled || o.start < at || o.start >= at + DAY) continue;
      const line = `${clock(o.start)} ${eventName(o.series)}`;
      lines.set(line, [...(lines.get(line) ?? []), ...(o.series.alliance_id ? [plain(tagOf(o.series.alliance_id))] : [])]);
    }
    return lines.size ? `**${day(at)}**\n${[...lines].map(([line, tags]) => (tags.length ? `${line}: ${tags.join(', ')}` : line)).join('\n')}` : null;
  }).filter((d) => d !== null);
  return message([
    { title: `Week of ${day(monday).replace(/^\w+,? /, '')}`, description: running.join('\n') || 'No kingdom events are known yet.', color: GOLD },
    { title: 'Alliance events, all times in UTC', description: days.join('\n\n') || 'No alliance events are planned.', color: BLUE },
  ]);
}

const ROLE_NAMES: Record<Role, string> = { field_commander: 'Field Commander', marshal: 'Marshal', interior: 'Minister of Interior' };
export interface MinisterEntry { alliance_id: string; kind: string; slot: number; occurrence: string; role: Role; player_name: string }
export interface MinisterBooking { role: Role; title: string; player_name: string; starts_at: string; ends_at: string }

// Same rule as the page: only confirmed people are named, every other minister is open.
export function ministersMessage(plan: Map<Occurrence, Role[]>, entries: MinisterEntry[], bookings: MinisterBooking[], tagOf: (id: string | null) => string, from: number, to: number): Message {
  const items = [...plan].filter(([o]) => o.end > from && o.start < to).map(([o, roles]) => ({
    at: o.start,
    text: `${clock(o.start)} ${plain(tagOf(o.series.alliance_id))} ${eventName(o.series)}\n${roles.length ? ROLES.filter((r) => roles.includes(r)).map((role) => {
      const entry = entries.find((e) => e.alliance_id === o.series.alliance_id && e.kind === o.series.kind && e.slot === o.series.slot && e.role === role && Date.parse(e.occurrence) === o.regular);
      return `- ${ROLE_NAMES[role]}: ${entry ? `**${plain(entry.player_name)}**` : 'open'}`;
    }).join('\n') : '- no minister free'}`,
  }));
  for (const b of bookings) {
    if (Date.parse(b.ends_at) <= from || Date.parse(b.starts_at) >= to) continue;
    items.push({ at: Math.max(Date.parse(b.starts_at), from), text: `${plain(b.title)}, until ${date(b.ends_at)}\n- ${ROLE_NAMES[b.role]}: **${plain(b.player_name)}**` });
  }
  items.sort((a, b) => a.at - b.at);
  const days = [...new Set(items.map((i) => Math.floor(i.at / DAY)))].map((d) => ({
    title: day(d * DAY), color: BLUE, description: items.filter((i) => Math.floor(i.at / DAY) === d).map((i) => i.text).join('\n'),
  }));
  return message([{ title: 'Event ministers, all times in UTC', description: days.length ? 'The next seven days. This message updates itself.' : 'No event needs ministers in the next seven days.', color: GOLD }, ...days]);
}

// Sign-ups -------------------------------------------------------------------------------

export const SIGNUP_BUTTON = 'signup';
export const DAY_NAMES: Record<MinisterDay, string> = { 1: 'Monday, construction', 2: 'Tuesday, research', 4: 'Thursday, training' };
// Colours: 1 blue, 2 grey, 4 red.
export const button = (custom_id: string, label: string, style: 1 | 2 | 4): Component => ({ type: 2, custom_id, label, style });
// Everybody sees this in their own time zone.
const local = (time: number, style: 't' | 'R') => `<t:${Math.floor(time / 1000)}:${style}>`;
const moment = (iso: string) => `${date(new Date(iso).toISOString())} (${local(Date.parse(iso), 'R')})`;

function signupMessage(title: string, lines: string[], open: boolean, id: string): Message {
  return { ...message([{ title, description: lines.join('\n\n'), color: open ? GOLD : BLUE }]), components: open ? [{ type: 1, components: [button(`${SIGNUP_BUTTON}|${id}`, 'Sign up', 1)] }] : [] };
}
const HOW = 'Press the button and enter your player ID. You can change your answers there until the sign-up closes. Only you can see them.';

export function kvkSignupMessage(kingdom: number, key: string, days: { day: MinisterDay; closes_at: string }[], now: number): Message {
  const open = days.some((d) => Date.parse(d.closes_at) > now);
  const list = days.map((d) => `**${DAY_NAMES[d.day]}**: ${Date.parse(d.closes_at) > now ? `open until ${moment(d.closes_at)}` : 'closed'}`).join('\n');
  return signupMessage('KvK ministers: sign-up', [`Preparation from ${day(Date.parse(`${key}T00:00:00Z`))}. Everybody gets at most half an hour on each day.`, list, open ? HOW : 'The sign-up is closed.'], open, `kvk_signup|${kingdom}|${key}`);
}

// Without an event it was deleted.
export function fdtSignupMessage(kingdom: number, event: { id: number; starts_at: string; closes_at: string } | null, now: number): Message {
  if (!event) return signupMessage('Flamedragon Tyrant', ['This date was cancelled.'], false, '');
  const open = Date.parse(event.closes_at) > now;
  return signupMessage('Flamedragon Tyrant: sign-up', [`Begins on ${moment(event.starts_at)}.`, open ? `Sign-up open until ${moment(event.closes_at)}.` : 'The sign-up is closed.', ...(open ? [HOW] : [])], open, `fdt_signup|${kingdom}|${event.id}`);
}

// The published times of one alliance on one day, and who of them signed up without getting one.
export function ministerTimesMessage(tag: string, round: string, ministerDay: MinisterDay, slots: { slot: number; player_name: string }[], waiting: string[]): Message {
  const start = Date.parse(`${round}T00:00:00Z`) + (ministerDay - 1) * DAY;
  const lines = [...slots].sort((a, b) => a.slot - b.slot).map((s) => `${slotTime(s.slot)} to ${s.slot === 47 ? '24:00' : slotTime(s.slot + 1)} UTC (${local(start + s.slot * DAY / 48, 't')}): **${plain(s.player_name)}**`);
  return message([
    { title: `KvK minister times for ${tag}`, description: `**${DAY_NAMES[ministerDay]}**, ${day(start)}\n\n${lines.join('\n') || 'Nobody from this alliance has a time on this day.'}`, color: GOLD },
    ...(waiting.length ? [{ title: 'Signed up, but no time was free', description: waiting.map(plain).join(', '), color: BLUE }] : []),
  ]);
}
