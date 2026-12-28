export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export interface Series {
  id: number; alliance_id: string | null; kind: string; title: string | null; slot: number | null; round: string | null;
  starts_at: string; duration_minutes: number; every_days: number | null; ends_at: string | null;
}
export interface Exception { series_id: number; occurrence: string; new_start: string | null }
export interface Occurrence { series: Series; regular: number; start: number; end: number; moved: boolean; cancelled: boolean }

// Weeks run from Monday 00:00 UTC. The epoch was a Thursday.
export const weekStart = (time: number) => Math.floor((time - 4 * DAY) / (7 * DAY)) * 7 * DAY + 4 * DAY;

// Every date that touches the window, with single changes applied. Cancelled dates are kept and marked.
export function occurrences(series: Series[], exceptions: Exception[], from: number, to: number): Occurrence[] {
  const changes = new Map(exceptions.map((e) => [`${e.series_id}/${Date.parse(e.occurrence)}`, e]));
  const result: Occurrence[] = [];
  const add = (s: Series, regular: number) => {
    const change = changes.get(`${s.id}/${regular}`);
    const start = change?.new_start ? Date.parse(change.new_start) : regular;
    const end = start + s.duration_minutes * 60_000;
    if (end > from && start < to) result.push({ series: s, regular, start, end, moved: Boolean(change?.new_start), cancelled: change?.new_start === null });
  };
  for (const s of series) {
    const first = Date.parse(s.starts_at);
    const last = s.ends_at ? Date.parse(s.ends_at) : Infinity;
    if (!s.every_days) { add(s, first); continue; }
    const step = s.every_days * DAY;
    const seen = new Set<number>();
    const begin = first + Math.max(0, Math.floor((from - s.duration_minutes * 60_000 - first) / step)) * step;
    for (let at = begin; at < to && at < last; at += step) { seen.add(at); add(s, at); }
    // Dates moved into this window from elsewhere.
    for (const e of exceptions) {
      const regular = Date.parse(e.occurrence);
      if (e.series_id === s.id && e.new_start && !seen.has(regular)) add(s, regular);
    }
  }
  return result.sort((a, b) => a.start - b.start || rank(a.series) - rank(b.series));
}

// SSL legion 1, SSL legion 2, Swordland legion 1, legion 2, Tri-Alliance, Bear Trap.
export function rank(s: Series): number {
  if (s.kind === 'summit_league') return s.slot === 1 ? 1 : 2;
  if (s.kind === 'swordland') return s.slot === 1 ? 3 : 4;
  return s.kind === 'tri_alliance' ? 5 : s.kind === 'bear_trap' ? 6 : 7;
}

// Overlaps between different alliances: they compete for the same ministers. Only a warning.
export function conflicts(all: Occurrence[]): Map<Occurrence, Occurrence[]> {
  const relevant = all.filter((o) => !o.cancelled && o.series.alliance_id && o.series.kind !== 'other');
  return new Map(relevant.map((o) => [o, relevant.filter((other) =>
    other.series.alliance_id !== o.series.alliance_id && other.start < o.end && o.start < other.end)] as const).filter(([, list]) => list.length));
}

// The five preparation days run until 10:00 UTC on day six, as in the season before. A new one follows every 28 days.
export function kvkPhase(prepStart: string | null, now: number) {
  if (!prepStart) return null;
  const start = Date.parse(prepStart);
  if (now < start) return { phase: 'before', until: start, expected: false } as const;
  if (now < start + 5 * DAY + 10 * HOUR) return { phase: 'prep', until: start + 5 * DAY + 10 * HOUR, expected: false } as const;
  if (now < start + 8 * DAY) return { phase: 'battle', until: start + 8 * DAY, expected: false } as const;
  return { phase: 'before', until: start + Math.ceil((now - start) / (28 * DAY)) * 28 * DAY, expected: true } as const;
}
