// The sign-up forms of the Discord bot, in English like all its messages. Decides what a click answers, the function around it talks to Discord and the database.
import { BUILDINGS, constructionPoints, levelName, levelsFit, levelsFor, type SurveyBuilding } from './construction.ts';
import { button, DAY_NAMES, plain, SIGNUP_BUTTON, type Component, type Message } from './discord.ts';
import { AVAILABILITY, tierName, TIERS, tierTooHigh, TROOPS, usualTier } from './fdt.ts';
import { slotRanges, slotTime, type MinisterDay } from './kvkministers.ts';

type Topic = 'kvk_signup' | 'fdt_signup';
type Part = Record<string, unknown> & { slots?: number[]; draft?: number[] };
export interface State {
  days?: { day: MinisterDay; closes_at: string }[]; starts_at?: string;
  player?: { id: number; name: string; alliance_tag: string | null; town_center: number | null; mystic_score: number | null };
  answers?: Record<string, Part>;
}
// Both save functions throw an error whose message is a code from the database.
export interface Actions {
  state(topic: Topic, kingdom: number, event: string, user: string, player: number | null): Promise<State>;
  remember(topic: Topic, event: string, user: string, player: number, part: string, answers: Record<string, unknown>): Promise<Record<string, Part>>;
  kvk(kingdom: number, player: number, day: MinisterDay, slots: number[], amounts: Record<string, number>): Promise<void>;
  fdt(event: number, player: number, data: Record<string, unknown> | null): Promise<void>;
}
export interface Interaction {
  type: number; member?: { user: { id: string } }; user?: { id: string }; message?: { flags?: number };
  data: { custom_id: string; components?: { component?: { custom_id: string; value?: string | null; values?: string[] } }[] };
}
export interface Modal { custom_id: string; title: string; components: object[] }
// A form has to be the first answer to a click. Everything that saves first tells Discord to wait.
export type Answer = { modal: Modal } | { panel: Message; update: boolean } | { later: () => Promise<Message>; update: boolean };

const GOLD = 0xd9a227, RED = 0xa3312a;
const ERRORS: Record<string, string> = {
  player_not_here: 'This player ID is not in our kingdom. Please check it. New players appear in the hub within a day.',
  player_banned: 'This player has an active ban and cannot sign up.',
  signup_closed: 'This sign-up is closed.',
  signup_invalid: 'Some answers are not valid. Please check your numbers.',
  not_allowed: 'This sign-up is switched off at the moment.',
};
const known = (error: unknown) => {
  const text = ERRORS[(error as Error).message];
  if (!text) throw error;
  return text;
};
const box = (description: string, components: Component[] = [], color = GOLD, title?: string): Message => ({ embeds: [{ ...(title && { title }), description, color }], components, allowed_mentions: { parse: [] } });
export const failure = (text = 'Something went wrong. Please try again in a minute.') => box(text, [], RED);

// Fields of a form -------------------------------------------------------------------

const label = (text: string, component: object, description?: string) => ({ type: 18, label: text, ...(description && { description }), component });
const text = (id: string, value: unknown, required: boolean, style = 1) => ({ type: 4, custom_id: id, style, required, max_length: style === 1 ? 20 : 400, ...(value !== undefined && value !== '' && { value: String(value) }) });
const select = (id: string, options: { value: string; label: string; default: boolean }[], many: boolean) =>
  ({ type: 3, custom_id: id, options, ...(many ? { required: false, min_values: 0, max_values: options.length, placeholder: 'No time in this half' } : { required: true }) });

interface Amount { id: string; label: string; hint: string; whole: boolean }
const whole = (id: string, name: string): Amount => ({ id, label: name, hint: 'How many you will have. 0 if none.', whole: true });
const days = (name: string): Amount => ({ id: 'speedups', label: `${name} speedups in days`, hint: 'Including general ones, for example 12.5', whole: false });
const AMOUNTS: Record<MinisterDay, Amount[]> = {
  1: [whole('truegold', 'Truegold'), whole('tempered', 'Tempered Truegold'), days('Construction')],
  2: [days('Research'), whole('dust', 'Truegold Dust')],
  4: [days('Training')],
};
const BUILDING_NAMES: Record<SurveyBuilding, string> = {
  barracks: 'Barracks', range: 'Range', stable: 'Stable', embassy: 'Embassy', command_center: 'Command Center', war_academy: 'War Academy', infirmary: 'Infirmary',
};
const TROOP_NAMES = { infantry: 'Infantry', cavalry: 'Cavalry', archers: 'Archers' };
const AVAILABLE = { full: 'Whole event', most: 'Most of the event', some: 'Part of the event' };

// 1500, 1.500 and 1,500 are the same whole number. For days a dot or comma is a decimal point, and 1.500 could be both, so it is refused.
export function readNumber(input: string, isWhole: boolean): number | null {
  const value = input.replace(/[\s'’]/g, '');
  if (/^\d{1,9}$/.test(value)) return Number(value);
  if (isWhole) return /^\d{1,3}([.,]\d{3})+$/.test(value) ? Number(value.replace(/[.,]/g, '')) : null;
  return /^\d{1,6}[.,]\d{1,2}$/.test(value) ? Number(value.replace(',', '.')) : null;
}

// One building in each line. An empty line stays empty.
export function readLevels(input: string, townCenter: number): { levels: Record<SurveyBuilding, number | null>; wrong: string[] } {
  const levels = Object.fromEntries(BUILDINGS.map((b) => [b, null])) as Record<SurveyBuilding, number | null>;
  const wrong: string[] = [];
  const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
  for (const line of input.split('\n').filter((l) => l.trim())) {
    const [name, value = ''] = line.split(':');
    const building = BUILDINGS.find((b) => letters(BUILDING_NAMES[b]) === letters(name!));
    const wanted = value.toUpperCase().replace(/\s/g, '').replace(/^(?=\d)/, 'TG');
    if (building && !wanted) continue;
    const level = building && levelsFor(building, townCenter).find((x) => levelName(x) === wanted);
    if (level) levels[building] = level; else wrong.push(line.trim());
  }
  return { levels, wrong };
}

// The forms ----------------------------------------------------------------------------

const isTG = (state: State) => (state.player?.town_center ?? 0) >= 35;
const amountsOf = ({ slots: _, draft: __, ...amounts }: Part = {}) => amounts as Record<string, number>;
const levelsOf = (part: Part = {}) => Object.fromEntries(BUILDINGS.filter((b) => part[b] !== undefined).map((b) => [b, part[b] as number]));
// At TG8 the points depend only on the other buildings, so without them nobody could be ranked.
const levelsMissing = (state: State) => (state.player!.town_center ?? 0) >= 70 && BUILDINGS.some((b) => state.answers?.['1']?.[b] === undefined);

const playerForm = (id: (...parts: (string | number)[]) => string): Modal => ({
  custom_id: id('player'), title: 'Your player ID',
  components: [label('Player ID', text('player', undefined, true), 'You find it in the game in your profile.')],
});

function dayForm(id: string, day: MinisterDay, part: Part = {}): Modal {
  const chosen = part.draft ?? part.slots ?? [];
  const half = (from: number) => {
    const slots = Array.from({ length: 24 }, (_, i) => from + i);
    const all = slots.every((s) => chosen.includes(s));
    return select(`slots${from}`, [{ value: 'all', label: `All times from ${slotTime(from)} to ${from ? '24:00' : '12:00'}`, default: all },
      ...slots.map((s) => ({ value: String(s), label: `${slotTime(s)} to ${s === 47 ? '24:00' : slotTime(s + 1)} UTC`, default: !all && chosen.includes(s) }))], true);
  };
  return {
    custom_id: id, title: DAY_NAMES[day],
    components: [...AMOUNTS[day].map((a) => label(a.label, text(a.id, part[a.id], true), a.hint)),
      label('When are you free? 00:00 to 12:00 UTC', half(0), 'Choose every time you can. More times mean a better chance.'), label('When are you free? 12:00 to 24:00 UTC', half(24))],
  };
}

function levelsForm(id: string, state: State): Modal {
  const part = state.answers?.['1'] ?? {};
  const name = levelName(state.player!.town_center!);
  return {
    custom_id: id, title: 'Buildings and construction speed',
    components: [
      label('Levels of your other buildings', text('levels', BUILDINGS.map((b) => `${BUILDING_NAMES[b]}: ${part[b] === undefined ? '' : levelName(part[b] as number)}`).join('\n'), (state.player!.town_center ?? 0) >= 70, 2),
        (state.player!.town_center ?? 0) >= 70 ? 'All are needed at TG8. Write TG7 or TG7-2.' : `Optional. Write TG4 or TG4-2. Empty means as your Town Center (${name}).`),
      label('Construction speed in % (optional)', text('speed', part.speed, false), 'Without boosts, for example 85.5'),
    ],
  };
}

function tyrantForm(id: string, state: State): Modal {
  const part = state.answers?.t ?? {};
  const usual = usualTier(state.player!.town_center);
  const radio = (name: string, options: [string, string][]) => ({ type: 21, custom_id: name, required: true, options: options.map(([value, title]) => ({ value, label: title, default: part[name] === value })) });
  return {
    custom_id: id, title: 'Flamedragon Tyrant',
    components: [
      ...TROOPS.map((troop) => label(`${TROOP_NAMES[troop]} tier`, select(troop, TIERS.map((tier) => ({ value: tier, label: tierName(tier), default: tier === (part[troop] ?? usual) })), false))),
      label('How long can you take part?', radio('availability', AVAILABILITY.map((a) => [a, AVAILABLE[a]]))),
      label('Will you be in the Discord voice chat?', radio('voice', [['yes', 'Yes'], ['no', 'No']])),
    ],
  };
}

// What only the person sees after the click: who signs up, what is saved, and what to do next.
function panel(topic: Topic, state: State, id: (...parts: (string | number)[]) => string, notice?: string, bad = false): Message {
  const { player, answers = {} } = state;
  const who = `**${plain(player!.name)}**${player!.alliance_tag ? ` [${plain(player!.alliance_tag)}]` : ''}, TC ${player!.town_center ? levelName(player!.town_center) : '?'}, ID ${player!.id}`;
  const rows: Component[] = [];
  const lines = [who];
  if (topic === 'kvk_signup') {
    for (const { day, closes_at } of state.days!) {
      const part = answers[day] ?? {};
      const open = Date.parse(closes_at) > Date.now();
      const points = day === 1 && part.slots ? constructionPoints(player!.town_center ?? 0, amountsOf(part) as { truegold: number; tempered: number; speedups: number; speed?: number }, levelsOf(part)) : null;
      lines.push(`**${DAY_NAMES[day]}**\n${part.slots ? [`Signed up for ${slotRanges(part.slots)} UTC`, AMOUNTS[day].map((a) => `${a.label}: ${part[a.id]}`).join(', '),
        points !== null && `Possible points: about ${points.toLocaleString('en-US')}`].filter(Boolean).join('\n') : open ? 'Not signed up here yet.' : 'The sign-up for this day is closed.'}`);
      if (!open) continue;
      const name = DAY_NAMES[day].split(',')[0]!;
      rows.push({ type: 1, components: [button(id('day', player!.id, day), `${part.slots ? 'Change' : 'Fill in'} ${name}`, part.slots ? 2 : 1),
        ...(day === 1 && isTG(state) ? [button(id('levels', player!.id), 'Building levels', 2)] : []),
        ...(part.slots ? [button(id('out', player!.id, day), `Remove ${name}`, 4)] : [])] });
    }
  } else {
    const part = answers.t;
    lines.push(part?.voice ? [`Signed up: ${AVAILABLE[part.availability as keyof typeof AVAILABLE]}, ${part.voice === 'yes' ? 'in voice chat' : 'not in voice chat'}`,
      ...TROOPS.map((troop) => `${TROOP_NAMES[troop]}: ${tierName(String(part[troop]))}${tierTooHigh(String(part[troop]), player!.town_center) ? ' (above your Town Center, please check)' : ''}`)].join('\n') : 'Not signed up here yet.');
    rows.push({ type: 1, components: [button(id('day', player!.id, 't'), part?.voice ? 'Change' : 'Fill in the form', part?.voice ? 2 : 1), ...(part?.voice ? [button(id('out', player!.id, 't'), 'Remove sign-up', 4)] : [])] });
  }
  rows.push({ type: 1, components: [button(id('who'), 'Another player', 2)] });
  if (notice) lines.unshift(notice);
  return box(lines.join('\n\n'), rows, bad ? RED : GOLD, 'Your sign-up');
}

// Clicks ---------------------------------------------------------------------------------

// custom_id: signup|topic|kingdom|event|action|player|part
export async function answer(interaction: Interaction, db: Actions): Promise<Answer> {
  const [mark, topic, kingdomText, event, action = 'open', playerText, part] = interaction.data.custom_id.split('|') as [string, Topic, string, string, string?, string?, string?];
  const user = (interaction.member?.user ?? interaction.user)!.id;
  // Never change the public message: only the answers that nobody else sees have this flag.
  const update = Boolean((interaction.message?.flags ?? 0) & 64);
  if (mark !== SIGNUP_BUTTON) return { panel: failure('This button is out of date.'), update };
  const kingdom = Number(kingdomText), player = Number(playerText);
  const id = (...parts: (string | number)[]) => [SIGNUP_BUTTON, topic, kingdom, event, ...parts].join('|');
  const retry: Component[] = [{ type: 1, components: [button(id('who'), 'Enter another ID', 1)] }];
  const state = (who: number | null) => db.state(topic, kingdom, event, user, who);
  const fields = Object.fromEntries((interaction.data.components ?? []).flatMap((c) => (c.component ? [[c.component.custom_id, c.component.values ?? c.component.value ?? '']] : []))) as Record<string, string | string[]>;
  const field = (name: string) => String(fields[name] ?? '');

  if (action === 'who') return { modal: playerForm(id) };
  if (action === 'open' || action === 'day' || action === 'levels') {
    let now: State;
    try { now = await state(action === 'open' ? null : player); } catch (error) { return { panel: failure(known(error)), update }; }
    if (action === 'open') return now.player ? { panel: panel(topic, now, id), update } : { modal: playerForm(id) };
    if (action === 'levels' || (part === '1' && levelsMissing(now))) return { modal: levelsForm(id('levelsform', player), now) };
    return { modal: part === 't' ? tyrantForm(id('form', player, 't'), now) : dayForm(id('form', player, part!), Number(part) as MinisterDay, now.answers?.[part!]) };
  }

  const work = async (): Promise<Message> => {
    if (action === 'player') {
      const wanted = field('player').replace(/\s/g, '');
      if (!/^\d{1,15}$/.test(wanted)) return box('A player ID only has digits.', retry, RED);
      return panel(topic, await state(Number(wanted)), id);
    }
    const now = await state(player);
    const remember = async (answers: Record<string, unknown>, key = part!) => { now.answers = await db.remember(topic, event, user, player, key, answers); };
    const again = (notice: string, bad = false) => panel(topic, now, id, notice, bad);

    if (action === 'out') {
      if (part === 't') await db.fdt(Number(event), player, null); else await db.kvk(kingdom, player, Number(part) as MinisterDay, [], {});
      await remember({ slots: null, draft: null, voice: null });
      return again('Your sign-up was removed.');
    }
    if (part === 't') {
      const data = Object.fromEntries([...TROOPS, 'availability', 'voice'].map((name) => [name, Array.isArray(fields[name]) ? fields[name][0] : fields[name]]));
      try { await db.fdt(Number(event), player, { ...data, voice: data.voice === 'yes' }); } catch (error) { return again(known(error), true); }
      await remember(data);
      return again('Your sign-up is saved. You can change it until the sign-up closes.');
    }
    if (action === 'levelsform') {
      const { levels, wrong } = readLevels(field('levels'), now.player!.town_center ?? 0);
      const speed = field('speed').trim() ? readNumber(field('speed').replace('%', ''), false) : null;
      if (field('speed').trim() && (speed === null || speed > 1000)) wrong.push(`Construction speed: ${field('speed')}`);
      if (wrong.length) return again(`Please check these entries, nothing was saved:\n${wrong.map(plain).join('\n')}`, true);
      if (!levelsFit(now.player!.town_center ?? 0, Object.fromEntries(Object.entries(levels).filter(([, level]) => level !== null)))) {
        return again('These building levels cannot exist together in the game. Please check them, nothing was saved.', true);
      }
      await remember({ ...levels, speed }, '1');
      const one = now.answers!['1']!;
      if (levelsMissing(now)) return again('Some levels are still missing. At TG8 all of them are needed.', true);
      if (!one.slots) return again('Your levels are saved. Now fill in Monday.');
      try { await db.kvk(kingdom, player, 1, one.slots, amountsOf(one)); } catch (error) { return again(known(error), true); }
      return again('Your levels are saved.');
    }
    const day = Number(part) as MinisterDay;
    const slots = [0, 24].flatMap((from) => {
      const values = (fields[`slots${from}`] ?? []) as string[];
      return values.includes('all') ? Array.from({ length: 24 }, (_, i) => from + i) : values.map(Number).sort((a, b) => a - b);
    });
    const numbers = AMOUNTS[day].map((a) => ({ ...a, value: readNumber(field(a.id), a.whole) }));
    // Kept as a draft first, so that nobody has to choose all times again after a typing error.
    await remember({ draft: slots, ...Object.fromEntries(numbers.filter((x) => x.value !== null).map((x) => [x.id, x.value])) });
    const wrong = numbers.filter((x) => x.value === null);
    if (wrong.length) return again(`This is not a clear number: ${wrong.map((x) => `${x.label} (${plain(field(x.id))})`).join(', ')}. ${wrong.some((x) => !x.whole) ? 'Write days like 12 or 12.5. ' : ''}Your sign-up was not changed.`, true);
    if (!slots.length) return again('Choose at least one time. Your sign-up was not changed.', true);
    try { await db.kvk(kingdom, player, day, slots, amountsOf(now.answers![part!])); } catch (error) { return again(known(error), true); }
    await remember({ slots, draft: null });
    return again('Your sign-up is saved. You can change it until the sign-up closes.');
  };
  return { update, later: () => work().catch((error) => box(known(error), (error as Error).message === 'player_not_here' ? retry : [], RED)) };
}
