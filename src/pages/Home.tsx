import { useEffect, useState } from 'react';
import { db, KINGDOM, loadCalendar, ok, rpc, type Kingdom } from '../api.ts';
import { useT } from '../i18n.tsx';
import { DAY, HOUR, kvkPhase } from '../lib/calendar.ts';
import { kvkRanking } from '../lib/ranking.ts';
import { Field, Loaded, Tag, useAction, useLoad } from '../ui.tsx';
import { eventName } from './Calendar.tsx';
import { loadCastle } from './Castle.tsx';
import { loadResults, loadSeasons, RankingBars } from './Ranking.tsx';

interface Info { king_name: string | null; king_alliance: string | null; king_since: string | null; kvk_prep_start: string | null; kvk_opponent: number | null }

// The entrance plays once per visit, not every time somebody comes back to this page.
let greeted = false;

export function Home({ kingdom, canEdit, reload }: { kingdom: Kingdom; canEdit: boolean; reload: () => void }) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const [greet] = useState(!greeted);
  const { run, busy, message } = useAction();
  const info = useLoad(() => ok(db.from('kingdom_info').select('*').eq('kingdom_id', KINGDOM).limit(1)) as Promise<Info[]>, []);
  useEffect(() => { if (info.data) greeted = true; }, [info.data]);
  const on = (module: string) => kingdom.modules.some((m) => m.module === module && m.enabled);
  const state = info.data?.[0];
  const nap = kingdom.alliances.filter((a) => a.is_nap && a.active);
  return (
    <div className={greet ? 'home greet' : 'home'}>
      <div className={info.data || info.error ? undefined : 'hero-space'}>
        <Loaded from={info}>{([row]) => <Kvk prepStart={row?.kvk_prep_start ?? null} opponent={row?.kvk_opponent ?? null} />}</Loaded>
      </div>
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
      <div className="columns">
        {on('kvk_ranking') && <Ranked tags={nap.map((a) => a.tag)} />}
        <div className="aside">
          {on('calendar') && <Running kingdom={kingdom} />}
          {on('castle') ? <Throne /> : state?.king_name && <King state={state} />}
        </div>
      </div>
      <h2>{t('napAlliances')}</h2>
      <ul className="members">{nap.map((a) => <li key={a.id}><Tag tag={a.tag} /> <span className="quiet">{a.name}</span></li>)}</ul>
    </div>
  );
}

// The countdown leads the page. Below it lie the days of the preparation, filled up to now.
function Kvk({ prepStart, opponent }: { prepStart: string | null; opponent: number | null }) {
  const { t, d, weekday, dayNumber } = useT();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const kvk = kvkPhase(prepStart, now);
  if (!prepStart || !kvk) return <h1>{t('kingdom')} {KINGDOM}</h1>;
  const left = Math.max(0, kvk.until - now);
  const two = (value: number) => String(Math.floor(value)).padStart(2, '0');
  const start = Date.parse(prepStart);
  const days = Array.from({ length: 6 }, (_, i) => ({ from: start + i * DAY, to: start + i * DAY + (i < 5 ? DAY : 10 * HOUR) }));
  return (
    <section className="hero">
      <h1>{t('kvk')}{opponent && !kvk.expected && ` ${t('opponent', { n: opponent })}`}</h1>
      <div className="countdown" role="timer">
        <div><b>{Math.floor(left / DAY)}</b><span>{t('unit_days')}</span></div>
        <div><b>{two((left % DAY) / HOUR)}</b><span>{t('unit_hours')}</span></div>
        <div><b>{two((left % HOUR) / 60_000)}</b><span>{t('unit_minutes')}</span></div>
        <div><b>{two((left % 60_000) / 1000)}</b><span>{t('unit_seconds')}</span></div>
      </div>
      <p className="quiet">{t(kvk.expected ? 'kvk_before_expected' : `kvk_${kvk.phase}`)}: {d(new Date(kvk.until).toISOString())}</p>
      {kvk.phase !== 'before' && (
        <ol className="campaign">{days.map(({ from, to }) => (
          <li key={from} className={now >= from && now < to ? 'today' : undefined}>
            <span>{weekday(from)} <span>{dayNumber(from)}</span></span>
            <i style={{ width: `${Math.min(1, Math.max(0, (now - from) / (to - from))) * 100}%` }} />
          </li>
        ))}</ol>
      )}
    </section>
  );
}

function Ranked({ tags }: { tags: string[] }) {
  const { t } = useT();
  const load = useLoad(async () => {
    const [season] = await loadSeasons();
    return season ? kvkRanking((await loadResults(season.starts_at)).filter((r) => tags.includes(r.tag))) : [];
  }, []);
  return (
    <section className="panel ranked">
      <Loaded from={load}>{(rows) => (rows.length ? <RankingBars rows={rows} /> : <><h2>{t('kvkRanking')}</h2><p className="quiet">{t('noSeasons')}</p></>)}</Loaded>
    </section>
  );
}

function Running({ kingdom }: { kingdom: Kingdom }) {
  const { t, time } = useT();
  const today = Math.floor(Date.now() / DAY) * DAY;
  const load = useLoad(() => loadCalendar(today, today + DAY), [today]);
  const left = (end: string) => {
    const days = Math.ceil((Date.parse(end) - Date.now()) / DAY);
    return Date.parse(end) <= today + DAY ? t('endsToday') : days === 1 ? t('oneDayLeft') : t('daysLeft', { n: days });
  };
  return (
    <section>
      <h2>{t('today')}</h2>
      <Loaded from={load}>{({ occurrences, events }) => {
        const own = occurrences.filter((o) => !o.cancelled);
        if (!own.length && !events.length) return <p className="quiet">{t('nothingToday')}</p>;
        return (
          <ul className="running">
            {own.map((o) => (
              <li key={`${o.series.id}/${o.regular}`}><span><Tag tag={kingdom.alliances.find((a) => a.id === o.series.alliance_id)?.tag ?? t('kingdomEvents')} /> {eventName(o.series, t)}</span><time>{time(o.start)}</time></li>
            ))}
            {events.map((e) => <li key={`${e.name}/${e.starts_at}`}><span>{e.name}</span><span className="quiet">{left(e.ends_at)}</span></li>)}
          </ul>
        );
      }}</Loaded>
      <p><a href="#/calendar">{t('openCalendar')}</a></p>
    </section>
  );
}

// Who rules now, and who is next in the rotation.
function Throne() {
  const { t, date } = useT();
  const load = useLoad(loadCastle, []);
  return (
    <section>
      <h2><a href="#/castle">{t('castle')}</a></h2>
      <Loaded from={load}>{({ reigns: [current], turns }) => (
        <ol className="line">
          {current && <li className="current"><strong>{current.holder_name ?? '–'}</strong> <Tag tag={current.alliance_tag} /><span className="quiet">{t(`reign_${current.kind}`)} {t('kingSince', { date: date(Date.parse(current.starts_at)) })}</span></li>}
          {turns.map((turn) => <li key={turn.battle_at}><Tag tag={turn.planned ?? turn.proposal} /><span className="quiet">{date(Date.parse(turn.battle_at))}, {t(`reign_${turn.kind}`)}{!turn.planned && ` (${t('proposal')})`}</span></li>)}
        </ol>
      )}</Loaded>
    </section>
  );
}

function King({ state }: { state: Info }) {
  const { t, date } = useT();
  return (
    <section>
      <h2>{t('king')}</h2>
      <ol className="line"><li className="current"><strong>{state.king_name}</strong> <Tag tag={state.king_alliance} />{state.king_since && <span className="quiet">{t('kingSince', { date: date(Date.parse(state.king_since)) })}</span>}</li></ol>
    </section>
  );
}
