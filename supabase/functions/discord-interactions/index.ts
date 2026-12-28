// Answers clicks on the sign-up buttons of the bot. Discord calls it directly and signs each call.
// Without any package, because Discord only waits three seconds and this function may have to start first.
import { answer, failure, type Actions, type Interaction } from '../../../src/lib/discordsignup.ts';
import type { Message } from '../../../src/lib/discord.ts';

const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
async function database(path: string, body?: object) {
  const response = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/${path}`, {
    method: body ? 'POST' : 'GET', headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(data?.message ?? `Database answered ${response.status}`);
  return data;
}

const loadKey = async () => {
  const hex = (await database('discord_app?select=verify_key'))[0]?.verify_key as string | undefined;
  return hex ? crypto.subtle.importKey('raw', bytes(hex), { name: 'Ed25519' }, false, ['verify']) : null;
};
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
let key = loadKey().catch(() => null);

async function fromDiscord(request: Request, body: string) {
  const [signature, time] = [request.headers.get('x-signature-ed25519') ?? '', request.headers.get('x-signature-timestamp') ?? ''];
  if (!/^[0-9a-f]{128}$/i.test(signature) || Math.abs(Date.now() / 1000 - Number(time)) > 300) return false;
  const known = await key ?? await (key = loadKey().catch(() => null));
  return known !== null && crypto.subtle.verify({ name: 'Ed25519' }, known, bytes(signature), new TextEncoder().encode(time + body));
}

const actions: Actions = {
  state: (topic, kingdom, event, user, player) => database('rpc/discord_signup', { p_topic: topic, p_kingdom: kingdom, p_event: event, p_user: user, p_player: player }),
  remember: (topic, event, user, player, part, answers) => database('rpc/save_discord_answers', { p_topic: topic, p_event: event, p_user: user, p_player: player, p_part: part, p_answers: answers }),
  kvk: (kingdom, player, day, slots, amounts) => database('rpc/save_kvk_signup', { p_kingdom: kingdom, p_player: player, p_days: [{ day, slots, amounts }] }),
  fdt: (event, player, data) => database('rpc/save_fdt_signup', { p_event: event, p_player: player, p_data: data }),
};

const HIDDEN = 64; // Only the person who clicked sees the answer.
const reply = (panel: Message, update: boolean) => Response.json({ type: update ? 7 : 4, data: { ...panel, ...(update ? {} : { flags: HIDDEN }) } });

Deno.serve(async (request) => {
  const body = await request.text();
  if (request.method !== 'POST' || !await fromDiscord(request, body)) return new Response('invalid request signature', { status: 401 });
  const interaction = JSON.parse(body) as Interaction & { application_id: string; token: string };
  if (interaction.type === 1) return Response.json({ type: 1 });
  if (interaction.type !== 3 && interaction.type !== 5) return reply(failure('This bot has no commands.'), false);
  try {
    const result = await answer(interaction, actions);
    if ('modal' in result) return Response.json({ type: 9, data: result.modal });
    if ('panel' in result) return reply(result.panel, result.update);
    EdgeRuntime.waitUntil(finish(interaction, result.later));
    return Response.json(result.update ? { type: 6 } : { type: 5, data: { flags: HIDDEN } });
  } catch (error) {
    console.error((error as Error).message);
    return reply(failure(), false);
  }
});

async function finish(interaction: { application_id: string; token: string }, later: () => Promise<Message>) {
  const message = await later().catch((error) => { console.error((error as Error).message); return failure(); });
  const response = await fetch(`https://discord.com/api/v10/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(message), signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) console.error(`Discord answered ${response.status}: ${await response.text()}`);
}
