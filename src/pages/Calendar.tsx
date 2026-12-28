import { useState } from 'react';
import { KINGDOM, loadCalendar, rpc, type Kingdom, type Me } from '../api.ts';
import { useT, type Key, type Translate } from '../i18n.tsx';
import { conflicts, DAY, weekStart, type KingdomEvent, type Occurrence, type Series } from '../lib/calendar.ts';
import { downloadCsv, Field, fromInput, Loaded, TimeInput, useAction, useLoad } from '../ui.tsx';

const KINDS = ['bear_trap', 'swordland', 'summit_league', 'tri_alliance', 'other'];
const TURNS: Record<string, number> = { bear_trap: 2, swordland: 14, tri_alliance: 28 };
const ROUNDS = ['Qualifier 1', 'Qualifier 2', 'Qualifier 3', 'Qualifier 4', 'Championship 1', 'Championship 2', 'Championship 3', 'Final'];

export function eventName(s: Series, t: Translate) {
  if (s.kind === 'other') return s.title ?? '';
  const slot = s.kind === 'bear_trap' ? String(s.slot) : `${t('legion')} ${s.slot}`;
  return [t(`kind_${s.kind}` as Key), slot, s.round, s.title].filter(Boolean).join(', ').replace('Bear Trap, ', 'Bear Trap ');
}

interface Props { me: Me | null; kingdom: Kingdom; canWrite: boolean }

export function Calendar({ me, kingdom, canWrite }: Props) {
  const { t, day, time, weekday, dayNumber } = useT();
  const today = Math.floor(Date.now() / DAY) * DAY;
  const [monday, setMonday] = useState(() => weekStart(Date.now()));
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<Occurrence | 'new' | null>(null);
  const { run, busy, message } = useAction();
  const load = useLoad(() => loadCalendar(monday, monday + 7 * DAY), [monday]);

  const admin = me?.role === 'super_admin' || me?.role === 'kingdom_admin';
  const mayEdit = (alliance: string | null) => canWrite && (admin || me?.alliance_id === alliance);
  const tagOf = (id: string | null) => kingdom.alliances.find((a) => a.id === id)?.tag;
  const act = (action: () => Promise<unknown>) => run(async () => { await action(); setOpen(null); load.reload(); }, t('saved'));
  const go = (weeks: number) => { setMonday(weeks ? monday + weeks * 7 * DAY : weekStart(Date.now())); setOpen(null); };

  return (
    <>
      <div className="title">
        <h1>{t('week', { date: day(monday).replace(/^\S+\s/, '') })}</h1>
        <button onClick={() => go(-1)}>{t('previous')}</button><button onClick={() => go(0)}>{t('thisWeek')}</button><button onClick={() => go(1)}>{t('next')}</button>
      </div>
      <Loaded from={load}>{({ occurrences, events }) => {
        const clashes = conflicts(occurrences);
        const shown = occurrences.filter((o) => !filter || (filter === '-' ? !o.series.alliance_id : o.series.alliance_id === filter));
        const spans = filter === '' || filter === '-' ? events : [];
        const label = (o: Occurrence) => [tagOf(o.series.alliance_id), eventName(o.series, t)].filter(Boolean).join(' ');
        return (
          <>
            <div className="filters">
              <select aria-label={t('alliance')} value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="">{t('everything')}</option><option value="-">{t('kingdomEvents')}</option>
                {kingdom.alliances.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.tag}</option>)}
              </select>
              <button onClick={() => downloadCsv(`calendar-${KINGDOM}-${new Date(monday).toISOString().slice(0, 10)}`, [
                ['Start (UTC)', 'End (UTC)', 'Alliance', 'Event', 'Status'],
                ...spans.map((e) => [e.starts_at, e.ends_at, null, e.name, e.expected ? t('expected') : null]),
                ...shown.map((o) => [new Date(o.start).toISOString(), new Date(o.end).toISOString(), tagOf(o.series.alliance_id) ?? null, eventName(o.series, t), o.cancelled ? t('cancelled') : o.moved ? t('moved') : null]),
              ])}>{t('exportCsv')}</button>
              {(admin ? canWrite : mayEdit(me?.alliance_id ?? null)) && <button className="primary" onClick={() => setOpen('new')}>{t('newEvent')}</button>}
              <span className="quiet">{t('gameTime')}</span>
            </div>
            {message}
            {open === 'new' && <EventForm key="new" old={null} me={me!} admin={admin} kingdom={kingdom} busy={busy} cancel={() => setOpen(null)}
              save={(data) => act(() => rpc('save_event', { p_kingdom: KINGDOM, p_id: null, p_data: data }))} />}
            {open && open !== 'new' && <Details key={`${open.series.id}/${open.regular}`} o={open} me={me!} admin={admin} kingdom={kingdom} busy={busy} close={() => setOpen(null)} act={act} />}
            {spans.some((e) => e.expected) && <p className="quiet">{t('expectedHint')}</p>}
            <div className="panel schedule">
            <div className="days" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => monday + i * DAY).map((date) => <span key={date} className={date === today ? 'today' : undefined}>{weekday(date)}<b>{dayNumber(date)}</b></span>)}</div>
            <Spans key={monday} events={spans} monday={monday} />
            {shown.length === 0 && spans.length === 0 && <p className="quiet">{t('noEvents')}</p>}
            {shown.length > 0 && <div className="week">{Array.from({ length: 7 }, (_, i) => monday + i * DAY).map((date) => (
              <section key={date} className="day">
                <h2>{day(date)}</h2>
                <ul>{shown.filter((o) => Math.max(o.start, monday) >= date && Math.max(o.start, monday) < date + DAY).map((o) => {
                  const body = (
                    <>
                      <time>{time(o.start)}</time>
                      <span>{o.cancelled ? <s>{label(o)}</s> : label(o)}
                        {(o.cancelled || o.moved) && <small>{t(o.cancelled ? 'cancelled' : 'moved')}</small>}
                        {clashes.has(o) && <small className="bad">{t('overlaps', { names: clashes.get(o)!.map(label).join(', ') })}</small>}
                      </span>
                    </>
                  );
                  const editable = mayEdit(o.series.alliance_id) && o.regular > Date.now();
                  return <li key={`${o.series.id}/${o.regular}`}>{editable ? <button className="event" onClick={() => { setOpen(o); scrollTo(0, 0); }}>{body}</button> : <div className="event">{body}</div>}</li>;
                })}</ul>
              </section>
            ))}</div>}
            </div>
          </>
        );
      }}</Loaded>
    </>
  );
}

// Events of the whole kingdom usually last for days, so they lie across the week. A click shows the exact times.
function Spans({ events, monday }: { events: KingdomEvent[]; monday: number }) {
  const { t, d, time, weekday, dayNumber } = useT();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<KingdomEvent | null>(null);
  if (!events.length) return null;
  const ends = (e: KingdomEvent) => {
    const start = Date.parse(e.starts_at), last = Date.parse(e.ends_at) - 1;
    return start % DAY ? `${weekday(start)} ${time(start)}` : t('until', { date: `${weekday(last)} ${dayNumber(last)}` });
  };
  return (
    <>
      <ul className="spans">{events.map((e) => {
        const from = Math.max(0, Math.floor((Date.parse(e.starts_at) - monday) / DAY));
        const to = Math.min(7, Math.ceil((Date.parse(e.ends_at) - monday) / DAY));
        const same = open && chosen?.name === e.name && chosen.starts_at === e.starts_at;
        return (
          <li key={`${e.name}/${e.starts_at}`} style={{ gridColumn: `${from + 1} / ${to + 1}` }}>
            <button className={`span ${e.name.endsWith('Castle Battle') ? 'battle' : e.expected ? 'expected' : ''}`} aria-expanded={same} onClick={() => { setChosen(e); setOpen(!same); }}>
              <span>{e.name}</span><small>{ends(e)}</small>
            </button>
          </li>
        );
      })}</ul>
      <div className={open ? 'reveal open' : 'reveal'} aria-live="polite"><div>
        {chosen && <p><strong>{chosen.name}</strong> <span>{d(chosen.starts_at)} – {d(chosen.ends_at)}</span>{chosen.expected && <span className="quiet"> ({t('expected')})</span>}</p>}
      </div></div>
    </>
  );
}

interface DetailsProps { o: Occurrence; me: Me; admin: boolean; kingdom: Kingdom; busy: boolean; close: () => void; act: (action: () => Promise<unknown>) => void }

function Details({ o, me, admin, kingdom, busy, close, act }: DetailsProps) {
  const { t, d } = useT();
  const [asking, setAsking] = useState(false);
  const [now] = useState(() => new Date(o.start).toISOString());
  const change = (start: string | null, cancelled: boolean) => act(() => rpc('change_occurrence', {
    p_id: o.series.id, p_occurrence: new Date(o.regular).toISOString(), p_new_start: start, p_cancelled: cancelled,
  }));
  return (
    <div className="pair">
      {o.series.every_days && (
        <form className="block" onSubmit={(e) => { e.preventDefault(); change(fromInput(new FormData(e.currentTarget).get('start')), false); }}>
          <h2>{t('moveOne')}</h2>
          <p>{eventName(o.series, t)}, {d(now)}</p>
          <TimeInput name="start" label={t('moveTo')} value={o.start} required />
          <div className="buttons">
            <button className="primary" disabled={busy}>{t('moveDate')}</button>
            {!o.cancelled && <button type="button" disabled={busy} onClick={() => change(null, true)}>{t('cancelDate')}</button>}
            {(o.cancelled || o.moved) && <button type="button" disabled={busy} onClick={() => change(null, false)}>{t('restoreDate')}</button>}
          </div>
        </form>
      )}
      <EventForm old={o.series} me={me} admin={admin} kingdom={kingdom} busy={busy} cancel={close}
        save={(data) => act(() => rpc('save_event', { p_kingdom: KINGDOM, p_id: o.series.id, p_data: data }))}>
        {asking
          ? <div><p>{t('confirmEnd')}</p><button type="button" disabled={busy} onClick={() => act(() => rpc('end_event', { p_id: o.series.id }))}>{t('confirmYes')}</button></div>
          : <button type="button" onClick={() => setAsking(true)}>{t('endEvent')}</button>}
      </EventForm>
    </div>
  );
}

interface FormProps { old: Series | null; me: Me; admin: boolean; kingdom: Kingdom; busy: boolean; save: (data: object) => void; cancel: () => void; children?: React.ReactNode }

function EventForm({ old, me, admin, kingdom, busy, save, cancel, children }: FormProps) {
  const { t } = useT();
  const [alliance, setAlliance] = useState(old ? old.alliance_id ?? '' : me.alliance_id ?? (admin ? kingdom.alliances[0]?.id ?? '' : ''));
  const [chosen, setKind] = useState(old?.kind ?? 'bear_trap');
  const kind = alliance ? chosen : 'other';
  const bear = kind === 'bear_trap';
  return (
    <form className="block" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      save({
        alliance_id: alliance || null, kind, title: form.get('title') || null, slot: kind === 'other' ? null : Number(form.get('slot')),
        round: form.get('round') || null, starts_at: fromInput(form.get('start')), duration_minutes: Number(form.get('duration')),
        every_days: Number(form.get('every')) || null, ends_at: fromInput(form.get('end')),
      });
    }}>
      <h2>{t(old ? 'editEvent' : 'newEvent')}</h2>
      {old?.every_days && <p>{t('editHint')}</p>}
      {admin && (
        <Field label={t('alliance')}><select value={alliance} onChange={(e) => setAlliance(e.target.value)}>
          <option value="">{t('wholeKingdom')}</option>
          {kingdom.alliances.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.tag} ({a.name})</option>)}
        </select></Field>
      )}
      {alliance && <Field label={t('kind')}><select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map((k) => <option key={k} value={k}>{t(`kind_${k}` as Key)}</option>)}</select></Field>}
      {kind === 'other' && <Field label={t('title')}><input name="title" required maxLength={80} defaultValue={old?.title ?? ''} /></Field>}
      {bear && <Field label={t('trap')}><input name="slot" type="number" min={1} max={99} required defaultValue={old?.slot ?? 1} /></Field>}
      {!bear && kind !== 'other' && <Field label={t('legion')}><select name="slot" defaultValue={old?.slot ?? 1}><option>1</option><option>2</option></select></Field>}
      {kind === 'summit_league' && <Field label={t('round')}><select name="round" defaultValue={old?.round ?? ''}><option value="">–</option>{ROUNDS.map((r) => <option key={r}>{r}</option>)}</select></Field>}
      <TimeInput name="start" label={t('start')} value={old?.starts_at ?? null} required />
      <Field label={t('duration')}><input key={kind} name="duration" type="number" min={5} max={10080} required defaultValue={old?.duration_minutes ?? (bear ? 30 : 60)} /></Field>
      <Field label={t('repeats')}><select key={kind} name="every" defaultValue={old ? old.every_days ?? '' : TURNS[kind] ?? ''}>
        <option value="">{t('once')}</option><option value="1">{t('everyDay')}</option>
        {[2, 7, 14, 28].map((n) => <option key={n} value={n}>{t('everyDays', { n })}</option>)}
      </select></Field>
      <TimeInput name="end" label={t('seriesEnd')} value={old?.ends_at ?? null} />
      <div className="buttons"><button className="primary" disabled={busy}>{t('saveEvent')}</button><button type="button" onClick={cancel}>{t('cancel')}</button></div>
      {children}
    </form>
  );
}
