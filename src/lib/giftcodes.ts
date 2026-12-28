// Reads the list of gift codes and the answers of the redemption page.
type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

// Accepts the known shapes of the list. An unknown one throws, so that nobody mistakes it for "no codes".
export function parseGiftCodes(body: unknown, now = Date.now()): { code: string; expires_at: string | null }[] {
  const data = isObject(body) ? body.data : null;
  const list = [body, isObject(data) ? data.giftCodes : null, isObject(body) ? body.codes : null, data].find(Array.isArray);
  if (!list) throw new Error('Code list has an unknown format');
  const found = new Map<string, { code: string; expires_at: string | null }>();
  for (const entry of list) {
    const row: Json = isObject(entry) ? entry : { code: entry };
    const code = typeof row.code === 'string' ? row.code.trim() : '';
    if (!/^[A-Za-z0-9_-]{2,80}$/.test(code)) continue;
    if (row.isActive === false || row.active === false || row.is_active === false) continue;
    const end = Date.parse(String(row.expiresAt ?? row.expires_at ?? ''));
    if (end <= now) continue;
    found.set(code, { code, expires_at: Number.isNaN(end) ? null : new Date(end).toISOString() });
  }
  if (list.length && !found.size && !list.some((e) => isObject(e) && typeof e.code === 'string' || typeof e === 'string')) throw new Error('Code list has an unknown format');
  return [...found.values()];
}

export const signedText = (code: string, player: number, kingdom: number, time: number) => `cdk=${code}&fid=${player}&kid=${kingdom}&time=${time}`;

export interface Answer { outcome: 'sent' | 'already_redeemed' | 'not_eligible' | 'failed' | 'retry' | 'used_up' | 'expired' | 'invalid'; result: number | null; message: string | null; wait: number }

const KNOWN: Record<number, Answer['outcome']> = {
  20000: 'sent', 40008: 'already_redeemed', 40011: 'not_eligible', 40017: 'not_eligible', 40006: 'not_eligible', 40020: 'failed',
  40005: 'used_up', 40007: 'expired', 40014: 'invalid', 40019: 'retry',
};
const BUSY = 60, UNKNOWN = 900; // Seconds to wait. An unknown answer, such as a wrong signature, would otherwise use up every job.

export function readAnswer(status: number, retryAfter: string | null, body: unknown): Answer {
  const message = isObject(body) && typeof body.msg === 'string' ? body.msg.slice(0, 200) : null;
  const code = isObject(body) && body.err_code != null && body.err_code !== '' ? Number(body.err_code) : null;
  const wait = Math.min(Math.max(Number(retryAfter) || 0, BUSY), 3600);
  if (status === 429 || status >= 500 || /TIMEOUT RETRY/i.test(message ?? '')) return { outcome: 'retry', result: code, message: message ?? `HTTP ${status}`, wait };
  const outcome = code === null ? undefined : KNOWN[code];
  if (!outcome) return { outcome: 'retry', result: code, message: `Unknown answer: ${message ?? `HTTP ${status}`}`.slice(0, 200), wait: Math.max(wait, UNKNOWN) };
  return { outcome, result: code, message, wait: outcome === 'retry' ? wait : 0 };
}
