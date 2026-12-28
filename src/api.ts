import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string;
const key = import.meta.env.VITE_SUPABASE_KEY as string;
export const KINGDOM = Number(import.meta.env.VITE_KINGDOM);
export const db = createClient(url, key);

export type Role = 'super_admin' | 'kingdom_admin' | 'alliance_admin' | 'member';
export type Grants = Record<string, 'read' | 'write'>;
export interface Me { id: string; username: string; role: Role; kingdom_id: number | null; alliance_id: string | null; grants: Grants }
export interface Alliance { id: string; tag: string; name: string; is_nap: boolean; active: boolean }
export interface Account {
  id: string; user_id: string | null; username: string; role: Role; alliance_id: string | null; disabled: boolean;
  module_grants: { module: string; level: 'read' | 'write' }[];
}
export interface Player {
  id: number; name: string; power: number | null; alliance_tag: string | null; town_center: number | null;
  last_active_at: string | null; power_changed_at: string | null; observed_at: string; note: string | null;
}
export interface Change { id: number; field: 'name' | 'alliance' | 'kingdom'; old_value: string | null; new_value: string | null; observed_at: string }
export interface Kingdom { languages: string[]; modules: { module: string; enabled: boolean }[]; alliances: Alliance[] }

interface Result<T> { data: T; error: { message: string } | null }
export async function ok<T>(request: PromiseLike<Result<T>>): Promise<NonNullable<T>> {
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}
export const rpc = <T = void>(name: string, args?: Record<string, unknown>) => ok(db.rpc(name, args)) as Promise<T>;

export async function loadKingdom(): Promise<Kingdom> {
  const [kingdom, modules, alliances] = await Promise.all([
    ok(db.from('kingdoms').select('languages').eq('id', KINGDOM).single()),
    ok(db.from('kingdom_modules').select('module, enabled, modules(position)').eq('kingdom_id', KINGDOM).order('modules(position)')),
    ok(db.from('alliances').select('id, tag, name, is_nap, active').eq('kingdom_id', KINGDOM).order('tag')),
  ]);
  return { languages: kingdom.languages as string[], modules, alliances };
}

export async function accountLink(body: { token: string; password?: string }): Promise<{ username: string; is_new?: boolean }> {
  const response = await fetch(`${url}/functions/v1/account-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: key },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'server_error');
  return result;
}
