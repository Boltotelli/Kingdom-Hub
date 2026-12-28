// Opens a one-time link: shows whose it is, then lets that person set their own password.
// The only place where login users are created, because that needs the service key.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { loginEmail, passwordProblem } from '../../../src/lib/credentials.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
};
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const input = await request.json().catch(() => null);
  if (typeof input?.token !== 'string' || !/^[0-9a-f]{64}$/.test(input.token)) return reply({ error: 'link_invalid' }, 400);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  const { data: link, error } = await admin.rpc('link_inspect', { p_token: input.token });
  if (error) return fail(error);
  if (!link) return reply({ error: 'link_invalid' }, 404);
  if (input.password === undefined) return reply(link);

  const problem = passwordProblem(input.password, link.username);
  if (problem) return reply({ error: problem }, 400);

  // Claiming first means a link opened twice at once can only succeed once.
  const claim = await admin.rpc('link_claim', { p_token: input.token });
  if (claim.error) return fail(claim.error);
  if (!claim.data) return reply({ error: 'link_invalid' }, 404);

  const { user_id, username } = claim.data;
  const saved = user_id
    ? await admin.auth.admin.updateUserById(user_id, { password: input.password })
    : await admin.auth.admin.createUser({ email: loginEmail(username), password: input.password, email_confirm: true });
  const userId = saved.data?.user?.id ?? null;

  // Without a user the link becomes usable again.
  const finish = await admin.rpc('link_finish', { p_token: input.token, p_user: saved.error ? null : userId });
  if (saved.error?.code === 'weak_password') return reply({ error: 'password_weak' }, 400);
  if (saved.error) return fail(saved.error);
  if (finish.error) return fail(finish.error);
  return reply({ username });
});

function fail(error: { message: string }) {
  console.error('account-link failed:', error.message);
  return reply({ error: 'server_error' }, 500);
}
