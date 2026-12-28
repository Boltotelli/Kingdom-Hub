import { STEPS, type Building, type Step } from './construction-data.ts';

// How many points somebody can make on the construction day. Taken over from the minister survey of Kingdom 1044.
// Levels are numbers as the game counts them: 30 is level 30, 35 is TG1, 40 is TG2, 70 is TG8.
export type SurveyBuilding = Exclude<Building, 'town_center'>;
export const BUILDINGS: SurveyBuilding[] = ['barracks', 'range', 'stable', 'embassy', 'command_center', 'war_academy', 'infirmary'];
const ORDER: Building[] = ['town_center', ...BUILDINGS];
const TG8 = 70;

export interface Construction { truegold: number; tempered: number; speedups: number; speed?: number }
type Levels = Record<Building, number>;

export const levelName = (level: number) => (level < 35 ? String(Math.min(level, 30)) : `TG${Math.floor((level - 30) / 5)}${level % 5 ? `-${level % 5}` : ''}`);

const needs = (step: Step) => step.slice(4) as unknown as [number, number][];
const allowed = (step: Step, levels: Levels) => needs(step).every(([building, level]) => levels[ORDER[building]!] >= level);

// Truegold levels of a building that this Town Center allows.
export const levelsFor = (building: SurveyBuilding, townCenter: number) =>
  STEPS[building].filter((s) => s[0] >= 35 && needs(s).every(([b, level]) => b !== 0 || level <= townCenter)).map((s) => s[0]);

function startLevels(townCenter: number, known: Partial<Levels>): Levels {
  const levels = { town_center: townCenter } as Levels;
  for (const building of BUILDINGS) {
    const unlock = needs(STEPS[building][0]!).find(([b]) => b === 0)?.[1] ?? 0;
    const usual = townCenter < unlock ? 0 : townCenter <= 34 ? Math.min(townCenter, 30) : Math.floor(townCenter / 5) * 5;
    levels[building] = known[building] ?? usual;
  }
  return levels;
}

// Levels that cannot exist together in the game are a typing error.
export function levelsFit(townCenter: number, known: Partial<Levels>) {
  const levels = startLevels(townCenter, known);
  return ORDER.every((building) => {
    const step = STEPS[building].find((s) => s[0] === levels[building]);
    return !step || allowed(step, levels);
  });
}

// Without boosts: 92.5 % at TG8 and half a point less for each level below, lowered by 10 points because the VIP level is unknown.
// With them: 10 % from the minister, 10 % Ground Works, 15 % Gray Wolf, and Double Time takes 20 % off the duration.
function speedFactor(townCenter: number, own?: number) {
  const base = own === undefined ? Math.max(0, 0.925 + (Math.max(townCenter, 35) - TG8) * 0.005 - 0.1) : own / 100;
  return (1 + base + 0.35) / 0.8;
}

// Follows the usual way up: finish the buildings of the current tier, then the Town Center, then the next tier, until something runs out.
// Null if the levels do not fit together.
export function constructionPoints(townCenter: number, have: Construction, known: Partial<Levels> = {}): number | null {
  if (!STEPS.town_center.some((s) => s[0] === townCenter) || !levelsFit(townCenter, known)) return null;
  const levels = startLevels(townCenter, known);
  const factor = speedFactor(townCenter, have.speed);
  let truegold = 0, tempered = 0, days = 0, unfinished: Building | null = null;
  const affordable = (s: Step) => truegold + s[1] <= have.truegold + 1e-9 && tempered + s[2] <= have.tempered + 1e-9;
  const pay = (s: Step) => { truegold += s[1]; tempered += s[2]; };

  // False when the way ends here.
  const build = (building: Building, step: Step): boolean => {
    if (!affordable(step)) return false;
    pay(step);
    const time = step[3] / 86_400 / factor;
    const left = Math.max(0, have.speedups - days);
    days += Math.min(time, left);
    if (time > left + 1e-9) { unfinished = building; return false; }
    levels[building] = step[0];
    return true;
  };
  const prepare = (step: Step, path: Building[]): boolean => needs(step).sort((a, b) => a[0] - b[0]).every(([b, level]) =>
    levels[ORDER[b]!] >= level || (b !== 0 && raise(ORDER[b]!, level, path)));
  function raise(building: Building, target: number, path: Building[] = []): boolean {
    if (path.includes(building)) return false;
    return STEPS[building].filter((s) => s[0] > levels[building] && s[0] <= target)
      .every((step) => prepare(step, [...path, building]) && build(building, step));
  }

  const tierDone = (tier: number) => BUILDINGS.every((building) => raise(building, tier));
  let open = townCenter < 35 || tierDone(Math.floor(townCenter / 5) * 5);
  for (let tier = Math.max(35, Math.floor(townCenter / 5) * 5 + 5); open && tier <= TG8; tier += 5) open = raise('town_center', tier) && tierDone(tier);

  // With the speedups gone, the second builder can still start something. Its material counts at the start.
  if (unfinished) {
    const starts = ORDER.filter((b) => b !== unfinished).map((b) => STEPS[b].find((s) => s[0] > levels[b]))
      .filter((s): s is Step => s !== undefined && allowed(s, levels) && affordable(s));
    const worth = (s: Step) => s[1] * 2000 + s[2] * 30_000;
    const best = starts.sort((a, b) => worth(b) - worth(a))[0];
    if (best) pay(best);
  }
  // Speedups count for each full minute, and only while there is something to build.
  return truegold * 2000 + tempered * 30_000 + Math.floor(days * 1440 + 1e-6) * 30;
}
