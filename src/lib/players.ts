const DAY = 86_400_000;
export const ACTIVE_DAYS = 30;

export interface Activity {
  last_active_at: string | null;
  power_changed_at: string | null;
}

export function lastSign(player: Activity): string | null {
  const times = [player.last_active_at, player.power_changed_at].filter((t) => t !== null);
  return times.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
}

// Active: seen online or changed power within 30 days. No data at all means unknown, not inactive.
export function activity(player: Activity, now = Date.now()): 'active' | 'inactive' | 'unknown' {
  const last = lastSign(player);
  if (!last) return 'unknown';
  return now - Date.parse(last) <= ACTIVE_DAYS * DAY ? 'active' : 'inactive';
}

// The source counts True Gold levels on from 30 in steps of five.
export function townCenter(level: number | null): string {
  if (level === null) return '–';
  return level < 35 ? String(Math.min(level, 30)) : `TG${Math.floor((level - 30) / 5)}`;
}
