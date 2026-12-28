import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fdtSignupMessage, kvkSignupMessage, ministerTimesMessage } from '../src/lib/discord.ts';
import { answer, readLevels, readNumber, type Actions, type Answer, type Interaction, type State } from '../src/lib/discordsignup.ts';

const soon = new Date(Date.now() + 86_400_000).toISOString(), past = new Date(Date.now() - 1000).toISOString();

// A small stand-in for the database.
function setup(player: Partial<NonNullable<State['player']>> | null, fail?: string) {
  const saved: unknown[] = [];
  let answers: NonNullable<State['answers']> = {};
  const db: Actions = {
    state: async (topic, _k, _e, _u, id) => ({
      ...(topic === 'kvk_signup' ? { days: [{ day: 1, closes_at: soon }, { day: 4, closes_at: soon }] } : { starts_at: soon, closes_at: soon }),
      ...((player || id) && { player: { id: id ?? 5, name: 'J*o', alliance_tag: 'BDB', town_center: 40, mystic_score: 1, ...player }, answers }),
    }),
    remember: async (_t, _e, _u, _p, part, more) => {
      const all = { ...answers[part], ...more };
      return answers = { ...answers, [part]: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null)) };
    },
    kvk: async (...args) => { if (fail) throw new Error(fail); saved.push(args); },
    fdt: async (...args) => { if (fail) throw new Error(fail); saved.push(args); },
  };
  const click = (custom_id: string, fields?: Record<string, string | string[]>, hidden = true): Promise<Answer> => answer({
    type: fields ? 5 : 3, member: { user: { id: '1' } }, message: { flags: hidden ? 64 : 0 },
    data: { custom_id, components: Object.entries(fields ?? {}).map(([id, v]) => ({ component: { custom_id: id, ...(Array.isArray(v) ? { values: v } : { value: v }) } })) },
  } as Interaction, db);
  const submit = async (id: string, fields?: Record<string, string | string[]>) => {
    const result = await click(id, fields);
    assert.ok('later' in result);
    return (await result.later());
  };
  return { saved, click, submit, answers: () => answers };
}
const K = 'signup|kvk_signup|1129|2026-12-28', F = 'signup|fdt_signup|1129|3';
const ids = (value: unknown): string[] => JSON.stringify(value).match(/"custom_id":"[^"]*"/g)?.map((x) => x.slice(13, -1)) ?? [];

test('first click asks for the player ID, later ones show the panel', async () => {
  const first = await setup(null).click(K, undefined, false);
  assert.ok('modal' in first && first.modal.custom_id === `${K}|player`);
  const later = await setup({}).click(K, undefined, false);
  assert.ok('panel' in later && !later.update); // The public message must stay as it is.
  assert.match(later.panel.embeds[0]!.description, /\*\*J\\\*o\*\* \[BDB\], TC TG2, ID 5/);
  assert.deepEqual(ids(later.panel.components), [`${K}|day|5|1`, `${K}|levels|5`, `${K}|day|5|4`, `${K}|who`]);
});

test('every form stays within the limits of Discord', async () => {
  const s = setup({ town_center: 70 });
  for (const id of [`${K}|who`, `${K}|day|5|1`, `${K}|levels|5`, `${K}|day|5|4`, `${F}|day|5|t`]) {
    const result = await s.click(id);
    assert.ok('modal' in result);
    assert.ok(result.modal.title.length <= 45 && result.modal.components.length <= 5);
    for (const field of result.modal.components as { label: string; description?: string; component: { options?: { default: boolean }[] } }[]) {
      assert.ok(field.label.length <= 45, field.label);
      assert.ok((field.description?.length ?? 0) <= 100, field.description);
      assert.ok((field.component.options?.length ?? 1) <= 25);
    }
  }
  const tiers = (await s.click(`${F}|day|5|t`)) as { modal: { components: { component: { options: { value: string; default: boolean }[] } }[] } };
  assert.deepEqual(tiers.modal.components[0]!.component.options.filter((o) => o.default).map((o) => o.value), ['tg8_t10']);
});

test('KvK: saves a day, keeps the times after a typing error, removes it', async () => {
  const s = setup({});
  let panel = await s.submit(`${K}|form|5|4`, { speedups: '1.500', slots0: ['3', '2'], slots24: [] });
  assert.match(panel.embeds[0]!.description, /not a clear number: Training speedups in days \(1\.500\)/);
  assert.equal(s.saved.length, 0);
  assert.deepEqual(s.answers()['4'], { draft: [2, 3] });
  panel = await s.submit(`${K}|form|5|4`, { speedups: '12,5', slots0: ['3', '2'], slots24: ['all'] });
  assert.deepEqual(s.saved[0], [1129, 5, 4, [2, 3, ...Array.from({ length: 24 }, (_, i) => 24 + i)], { speedups: 12.5 }]);
  assert.match(panel.embeds[0]!.description, /Signed up for 01:00–02:00, 12:00–00:00 UTC/);
  assert.ok(ids(panel.components).includes(`${K}|out|5|4`));
  panel = await s.submit(`${K}|out|5|4`);
  assert.deepEqual(s.saved[1], [1129, 5, 4, [], {}]);
  assert.match(panel.embeds[0]!.description, /removed[\s\S]*Not signed up here yet/);
  assert.match((await s.submit(`${K}|form|5|4`, { speedups: '1', slots0: [], slots24: [] })).embeds[0]!.description, /at least one time/);
});

test('KvK: a refused sign-up never looks saved', async () => {
  const s = setup({}, 'player_banned');
  const panel = await s.submit(`${K}|form|5|4`, { speedups: '1', slots0: ['1'], slots24: [] });
  assert.match(panel.embeds[0]!.description, /active ban[\s\S]*Not signed up here yet/);
});

test('KvK: at TG8 the building levels come first', async () => {
  const s = setup({ town_center: 70 });
  const first = await s.click(`${K}|day|5|1`);
  assert.ok('modal' in first && first.modal.custom_id === `${K}|levelsform|5`);
  const lines = (level: string) => ['Barracks', 'Range', 'Stable', 'Embassy', 'Command Center', 'War Academy', 'Infirmary'].map((b) => `${b}: ${level}`).join('\n');
  assert.match((await s.submit(`${K}|levelsform|5`, { levels: lines('TG9'), speed: '' })).embeds[0]!.description, /nothing was saved/);
  assert.match((await s.submit(`${K}|levelsform|5`, { levels: 'Barracks: TG7', speed: '' })).embeds[0]!.description, /still missing|cannot exist/);
  assert.match((await s.submit(`${K}|levelsform|5`, { levels: lines('tg7'), speed: '85,5 %' })).embeds[0]!.description, /Now fill in Monday/);
  const form = await s.click(`${K}|day|5|1`);
  assert.ok('modal' in form && form.modal.custom_id === `${K}|form|5|1`);
  const panel = await s.submit(`${K}|form|5|1`, { truegold: '12.000', tempered: '100', speedups: '50', slots0: ['0'], slots24: [] });
  assert.match(panel.embeds[0]!.description, /Possible points: about [1-9]/);
  assert.deepEqual((s.saved[0] as unknown[])[4], { truegold: 12000, tempered: 100, speedups: 50, speed: 85.5, barracks: 65, range: 65, stable: 65, embassy: 65, command_center: 65, war_academy: 65, infirmary: 65 });
});

test('Tyrant: the same answers as on the website', async () => {
  const s = setup({});
  const panel = await s.submit(`${F}|form|5|t`, { infantry: ['tg8_t11'], cavalry: ['tg2_t10'], archers: ['tg1_t10'], availability: 'most', voice: 'no' });
  assert.deepEqual(s.saved[0], [3, 5, { infantry: 'tg8_t11', cavalry: 'tg2_t10', archers: 'tg1_t10', availability: 'most', voice: false }]);
  assert.match(panel.embeds[0]!.description, /Most of the event, not in voice chat\nInfantry: TG8 T11 \(above your Town Center/);
  await s.submit(`${F}|out|5|t`);
  assert.deepEqual(s.saved[1], [3, 5, null]);
});

test('numbers and levels as people write them', () => {
  assert.deepEqual(['1500', '1.500', '1,500', '1 500', '1.5', 'x', ''].map((x) => readNumber(x, true)), [1500, 1500, 1500, 1500, null, null, null]);
  assert.deepEqual(['12', '12.5', '12,5', '1.500', '-1'].map((x) => readNumber(x, false)), [12, 12.5, 12.5, null, null]);
  const { levels, wrong } = readLevels('barracks : tg2\nCommand center: 1-3\nRange:\nHouse: TG1\nStable: TG3', 40);
  assert.deepEqual([levels.barracks, levels.command_center, levels.range, wrong], [40, 38, null, ['House: TG1', 'Stable: TG3']]);
});

test('public messages: the button goes when everything is closed', () => {
  const kvk = kvkSignupMessage(1129, '2026-12-28', [{ day: 1, closes_at: past }, { day: 4, closes_at: soon }], Date.now());
  assert.deepEqual(ids(kvk.components), [K]);
  assert.match(kvk.embeds[0]!.description, /Monday, construction\*\*: closed\n\*\*Thursday, training\*\*: open until .* UTC \(<t:\d+:R>\)/);
  assert.deepEqual(kvkSignupMessage(1129, '2026-12-28', [{ day: 1, closes_at: past }], Date.now()).components, []);
  assert.deepEqual(ids(fdtSignupMessage(1129, { id: 3, starts_at: soon, closes_at: soon }, Date.now()).components), [F]);
  assert.match(fdtSignupMessage(1129, null, Date.now()).embeds[0]!.description, /cancelled/);
});

test('minister times of one alliance', () => {
  const [times, waiting] = ministerTimesMessage('BDB', '2026-12-28', 4, [{ slot: 47, player_name: 'Z' }, { slot: 3, player_name: '_A_' }], ['B']).embeds;
  assert.equal(times!.description, '**Thursday, training**, Thursday 31 December\n\n01:30 to 02:00 UTC (<t:1798680600:t>): **\\_A\\_**\n23:30 to 24:00 UTC (<t:1798759800:t>): **Z**');
  assert.equal(waiting!.description, 'B');
});
