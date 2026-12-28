// Looks for new gift codes and redeems them one after the other. Started by the database, at most once a minute.
import { createHash } from 'node:crypto';
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { parseGiftCodes, readAnswer, signedText, type Answer } from '../../../src/lib/giftcodes.ts';

const CODES = 'https://kingshot.net/api/gift-codes';
const REDEEM = 'https://kingshot-giftcode.centurygame.com/api/gift_code';
const JOBS_PER_RUN = 16;
const RUN_MS = 35_000;
const PAUSE_MS = 2100;

Deno.serve(async (request) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const call = async (name: string, args?: Record<string, unknown>) => {
    const { data, error } = await db.rpc(name, args);
    if (error) throw new Error(error.message);
    return data;
  };
  if (await call('check_sync_secret', { p_secret: request.headers.get('x-sync-secret') ?? '' }).catch(() => false) !== true) {
    return Response.json({ error: 'not_allowed' }, { status: 401 });
  }
  const { kingdom, work } = await request.json().catch(() => ({}));
  if (!Number.isInteger(kingdom) || !Array.isArray(work)) return Response.json({ error: 'kingdom_missing' }, { status: 400 });

  // The caller only waits a few seconds, so the work continues after the answer.
  EdgeRuntime.waitUntil((async () => {
    if (work.includes('discover')) await discover(kingdom, call);
    if (work.includes('send')) await send(kingdom, call);
  })().catch((error) => console.error((error as Error).message)));
  return Response.json({ started: work }, { status: 202 });
});

type Call = (name: string, args?: Record<string, unknown>) => Promise<any>; // deno-lint-ignore no-explicit-any

async function discover(kingdom: number, call: Call) {
  let rows: object[] = [], problem: string | null = null;
  try {
    const response = await fetch(CODES, { headers: { Accept: 'application/json', 'User-Agent': 'kingdom-hub/1' }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Code list answered ${response.status}`);
    rows = parseGiftCodes(await response.json());
  } catch (error) {
    problem = (error as Error).message;
  }
  await call('save_found_codes', { p_kingdom: kingdom, p_rows: rows, p_error: problem });
}

async function send(kingdom: number, call: Call) {
  const salt = await call('gift_code_salt');
  if (!salt) throw new Error('gift_code_salt is missing in Vault');
  const start = Date.now();
  for (let done = 0; done < JOBS_PER_RUN && Date.now() - start < RUN_MS; done++) {
    if (done) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    const [job] = await call('claim_redeem_job', { p_kingdom: kingdom });
    if (!job) return;
    const answer = await redeem(job.code, job.player_id, kingdom, salt);
    await call('finish_redeem_job', { p_token: job.token, p_outcome: answer.outcome, p_result: answer.result, p_message: answer.message, p_wait: answer.wait });
    if (answer.outcome === 'retry') return;
  }
}

async function redeem(code: string, player: number, kingdom: number, salt: string): Promise<Answer> {
  const time = Math.floor(Date.now() / 1000);
  const fields = signedText(code, player, kingdom, time);
  const sign = createHash('md5').update(fields + salt).digest('hex');
  try {
    const response = await fetch(REDEEM, { method: 'POST', body: new URLSearchParams(`${fields}&sign=${sign}`), signal: AbortSignal.timeout(15_000) });
    return readAnswer(response.status, response.headers.get('retry-after'), await response.json().catch(() => null));
  } catch {
    return readAnswer(503, null, null); // No answer in time.
  }
}
