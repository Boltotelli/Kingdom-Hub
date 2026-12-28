import { useEffect, useState } from 'react';
import { KINGDOM, rpc } from '../api.ts';
import { useT } from '../i18n.tsx';
import { levelName } from '../lib/construction.ts';
import { Field, Tag, useAction } from '../ui.tsx';

export interface SurveyPlayer { id: number; name: string; alliance_tag: string | null; town_center: number | null; mystic_score: number | null }

// Answers stay on this device to fill in the form again. The server never hands them out by player ID, because IDs are no secret.
export function remembered<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; }
}
export const remember = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));

// The first step of every sign-up. No account is needed, only the player ID.
export function PlayerLookup({ player, onChange }: { player: SurveyPlayer | null; onChange: (player: SurveyPlayer | null) => void }) {
  const { t, n } = useT();
  const { run, busy, message } = useAction();
  const [id, setId] = useState(() => localStorage.getItem('playerId') ?? '');
  const find = (value: string) => run(async () => {
    const found = await rpc<SurveyPlayer>('survey_player', { p_kingdom: KINGDOM, p_player: Number(value) });
    localStorage.setItem('playerId', value);
    onChange(found);
  });
  useEffect(() => { if (/^\d{1,15}$/.test(id)) find(id); }, []);
  if (player) {
    return (
      <p className="picked"><strong>{player.name}</strong> <Tag tag={player.alliance_tag} /> <span className="quiet">TC {player.town_center ? levelName(player.town_center) : '–'}
        {player.mystic_score !== null && `, Mystic Trial ${n(player.mystic_score)}`}, ID {player.id}</span> <button type="button" onClick={() => onChange(null)}>{t('changePlayer')}</button></p>
    );
  }
  return (
    <form className="lookup" onSubmit={(event) => { event.preventDefault(); find(id.trim()); }}>
      <Field label={t('playerId')} hint={t('playerIdHint')}><input value={id} onChange={(e) => setId(e.target.value)} required inputMode="numeric" pattern="\s*[0-9]{1,15}\s*" autoComplete="off" /></Field>
      <button className="primary" disabled={busy}>{t('findMe')}</button>
      {message}
    </form>
  );
}
