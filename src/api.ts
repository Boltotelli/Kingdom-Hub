import { createClient } from '@supabase/supabase-js';
import { castleBattles, DAY, expectedEvents, occurrences, type Exception, type KingdomEvent, type Series } from './lib/calendar.ts';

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
  last_active_at: string | null; power_changed_at: string | null; observed_at: string; note: string | null; left_kingdom_at: string | null; moved_to: number | null;
}
export interface Change { id: number; field: 'name' | 'alliance' | 'kingdom'; old_value: string | null; new_value: string | null; observed_at: string }
export interface Kingdom { languages: string[]; announcement: string | null; discord_url: string | null; modules: { module: string; enabled: boolean }[]; alliances: Alliance[] }

interface Result<T> { data: T; error: { message: string } | null }
export async function ok<T>(request: PromiseLike<Result<T>>): Promise<NonNullable<T>> {
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}
export const rpc = <T = void>(name: string, args?: Record<string, unknown>) => ok(db.rpc(name, args)) as Promise<T>;

export async function loadKingdom(): Promise<Kingdom> {
  const [kingdom, modules, alliances] = await Promise.all([
    ok(db.from('kingdoms').select('languages, announcement, discord_url').eq('id', KINGDOM).single()),
    ok(db.from('kingdom_modules').select('module, enabled, modules(position)').eq('kingdom_id', KINGDOM).order('modules(position)')),
    ok(db.from('alliances').select('id, tag, name, is_nap, active').eq('kingdom_id', KINGDOM).order('tag')),
  ]);
  return { ...kingdom, modules, alliances } as Kingdom;
}

export interface LawVersion { law_id: number; version: number; number: number; text: string; valid_from: string; valid_to: string | null }
export const loadLaws = () => ok(db.from('law_versions').select('law_id, version, number, text, valid_from, valid_to')
  .eq('kingdom_id', KINGDOM).order('number').order('version', { ascending: false })) as Promise<LawVersion[]>;

export async function loadCalendar(from: number, to: number) {
  const [series, events] = await Promise.all([
    ok(db.from('event_series').select('id, alliance_id, kind, title, slot, round, starts_at, duration_minutes, every_days, ends_at, event_exceptions(series_id, occurrence, new_start)')
      .eq('kingdom_id', KINGDOM).lt('starts_at', new Date(to + 56 * 86_400_000).toISOString())),
    // The last eight weeks show which events return.
    ok(db.from('kingdom_events').select('name, starts_at, ends_at').eq('kingdom_id', KINGDOM)
      .gt('ends_at', new Date(Math.min(from, Date.now() - 57 * DAY)).toISOString())),
  ]);
  const list = series as unknown as (Series & { event_exceptions: Exception[] })[];
  const known = events as KingdomEvent[];
  const shown = [...known.filter((e) => Date.parse(e.starts_at) < to && Date.parse(e.ends_at) > from), ...expectedEvents(known, from, to, Date.now()), ...castleBattles(known, from, to)]
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.name.localeCompare(b.name));
  return { occurrences: occurrences(list, list.flatMap((s) => s.event_exceptions), from, to), events: shown };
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
