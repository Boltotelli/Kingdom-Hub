import { useEffect, useState } from 'react';
import { db, KINGDOM, loadCalendar, ok, rpc, type Kingdom } from '../api.ts';
import { useT } from '../i18n.tsx';
import { DAY, HOUR, kvkPhase } from '../lib/calendar.ts';
import { Field, Loaded, Shield, Tag, useAction, useLoad } from '../ui.tsx';
import { eventName } from './Calendar.tsx';

export function Home({ kingdom, canEdit, reload }: { kingdom: Kingdom; canEdit: boolean; reload: () => void }) {
  const { t, d } = useT();
  const [editing, setEditing] = useState(false);
  const { run, busy, message } = useAction();
  const info = useLoad(() => ok(db.from('kingdom_info').select('*').eq('kingdom_id', KINGDOM).limit(1)), []);
  const state = info.data?.[0];
  const calendarOn = kingdom.modules.some((m) => m.module === 'calendar' && m.enabled);
  return (
    <div className="home">
      <h1>{t('kingdom')} {KINGDOM}</h1>
      {kingdom.announcement && !editing && <p className="lead">{kingdom.announcement}</p>}
      {(kingdom.discord_url || canEdit) && !editing && (
        <div className="buttons">
          {kingdom.discord_url && <a className="button primary" href={kingdom.discord_url} target="_blank" rel="noreferrer">{t('joinDiscord')}</a>}
          {canEdit && <button onClick={() => setEditing(true)}>{t('editPage')}</button>}
        </div>
      )}
      {editing && (
        <form className="block" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          run(async () => {
            await rpc('save_kingdom_page', { p_kingdom: KINGDOM, p_announcement: form.get('announcement'), p_discord_url: form.get('discord') });
            setEditing(false);
            reload();
          }, t('saved'));
        }}>
          <Field label={t('announcement')}><textarea name="announcement" rows={4} maxLength={2000} defaultValue={kingdom.announcement ?? ''} /></Field>
          <Field label={t('discordLink')} hint={t('discordHint')}><input name="discord" type="url" defaultValue={kingdom.discord_url ?? ''} /></Field>
          <div className="buttons"><button className="primary" disabled={busy}>{t('save')}</button><button type="button" onClick={() => setEditing(false)}>{t('cancel')}</button></div>
        </form>
      )}
      {message}
      {state && (
        <div className="crown">
          {state.king_name && (
            <section>
              <h2>{t('king')}</h2>
              <p className="name">{state.king_alliance && <Shield tag={state.king_alliance} size={40} />}{state.king_name}</p>
              <p className="quiet">{state.king_alliance}{state.king_since && ` ${t('kingSince', { date: d(state.king_since) })}`}</p>
            </section>
          )}
          <Kvk prepStart={state.kvk_prep_start} opponent={state.kvk_opponent} />
        </div>
      )}
      {calendarOn && <Today kingdom={kingdom} />}
      <h2>{t('napAlliances')}</h2>
      <ul className="arms">
        {kingdom.alliances.filter((a) => a.is_nap && a.active).map((a) => (
          <li key={a.id}><Shield tag={a.tag} size={84} /><strong>{a.tag}</strong><span>{a.name}</span></li>
        ))}
      </ul>
    </div>
  );
}

function Kvk({ prepStart, opponent }: { prepStart: string | null; opponent: number | null }) {
  const { t, d } = useT();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const kvk = kvkPhase(prepStart, now);
  if (!kvk) return null;
  const left = kvk.until - now;
  const time = left >= 2 * DAY ? t('days', { n: Math.floor(left / DAY) }) : t('hours', { n: Math.floor(left / HOUR), m: Math.floor((left % HOUR) / 60_000) });
  return (
    <section>
      <h2>{t('kvk')}{opponent && !kvk.expected && ` ${t('opponent', { n: opponent })}`}</h2>
      <p className="name">{t(kvk.expected ? 'kvk_before_expected' : `kvk_${kvk.phase}`)} {t('inTime', { time })}</p>
      <p className="quiet">{d(new Date(kvk.until).toISOString())}</p>
    </section>
  );
}

function Today({ kingdom }: { kingdom: Kingdom }) {
  const { t, time } = useT();
  const today = Math.floor(Date.now() / DAY) * DAY;
  const load = useLoad(() => loadCalendar(today, today + DAY), [today]);
  return (
    <section>
      <h2>{t('today')}</h2>
      <Loaded from={load}>{({ occurrences, events }) => {
        const own = occurrences.filter((o) => !o.cancelled);
        if (!own.length && !events.length) return <p className="quiet">{t('nothingToday')}</p>;
        return (
          <ul className="todays">
            {own.map((o) => (
              <li key={`${o.series.id}/${o.regular}`}><time>{time(o.start)}</time><Tag tag={kingdom.alliances.find((a) => a.id === o.series.alliance_id)?.tag ?? t('kingdomEvents')} /><span>{eventName(o.series, t)}</span></li>
            ))}
            {events.length > 0 && <li className="quiet">{events.map((e) => e.name).join(', ')}</li>}
          </ul>
        );
      }}</Loaded>
      <p><a href="#/calendar">{t('openCalendar')}</a></p>
    </section>
  );
}
