import { useState } from 'react';
import { db, KINGDOM, loadCalendar, ok, rpc, type Kingdom, type Me } from '../api.ts';
import { useT } from '../i18n.tsx';
import { DAY, type Occurrence } from '../lib/calendar.ts';
import { allocate, ROLES, type Role } from '../lib/ministers.ts';
import { Field, fromInput, Loaded, PlayerPicker, Tag, TimeInput, useAction, useLoad, type Person } from '../ui.tsx';
import { eventName } from './Calendar.tsx';

interface Entry { alliance_id: string; kind: string; slot: number; occurrence: string; role: Role; player_id: number; player_name: string }
interface Booking { id: number; role: Role; title: string; player_id: number; player_name: string; starts_at: string; ends_at: string }
const SHOWN_DAYS = 14;

export function Ministers({ me, kingdom, canWrite }: { me: Me | null; kingdom: Kingdom; canWrite: boolean }) {
  const { t, d, day, time } = useT();
  const { run, busy, message } = useAction();
  const [chosen, setChosen] = useState<{ event: Occurrence; role: Role } | null>(null);
  const [booking, setBooking] = useState<Booking | 'new' | null>(null);
  const [person, setPerson] = useState<Person | null>(null);
  const today = Math.floor(Date.now() / DAY) * DAY;
  const load = useLoad(async () => {
    // One more day on both sides, because events at the edges can overlap.
    const [calendar, entries, bookings] = await Promise.all([
      loadCalendar(today - DAY, today + (SHOWN_DAYS + 1) * DAY),
      ok(db.from('event_ministers').select('alliance_id, kind, slot, occurrence, role, player_id, player_name').eq('kingdom_id', KINGDOM).order('occurrence', { ascending: false }).limit(1000)),
      ok(db.from('minister_bookings').select('id, role, title, player_id, player_name, starts_at, ends_at').eq('kingdom_id', KINGDOM).gt('ends_at', new Date(today - DAY).toISOString()).order('starts_at')),
    ]);
    const plan = allocate(calendar.occurrences, bookings as Booking[]);
    const events = [...plan].filter(([o]) => o.end > Date.now() && o.start < today + SHOWN_DAYS * DAY).map(([event, roles]) => ({ event, roles })).sort((a, b) => a.event.start - b.event.start);
    return { events, entries: entries as Entry[], bookings: (bookings as Booking[]).filter((b) => Date.parse(b.ends_at) > Date.now()) };
  }, [today]);

  const admin = me?.role === 'super_admin' || me?.role === 'kingdom_admin';
  const tagOf = (id: string | null) => kingdom.alliances.find((a) => a.id === id)?.tag ?? '?';
  const close = () => { setChosen(null); setBooking(null); setPerson(null); };
  const act = (action: () => Promise<unknown>) => run(async () => { await action(); close(); load.reload(); }, t('saved'));
  const mine = (e: Entry, o: Occurrence, role: Role) => e.alliance_id === o.series.alliance_id && e.kind === o.series.kind && e.slot === o.series.slot && e.role === role;
  const put = (o: Occurrence, role: Role, player: number | null) => rpc('save_minister', {
    p_kingdom: KINGDOM, p_alliance: o.series.alliance_id, p_kind: o.series.kind, p_slot: o.series.slot, p_occurrence: new Date(o.regular).toISOString(), p_role: role, p_player: player,
  });

  return (
    <>
      <div className="title"><h1>{t('ministers')}</h1>{canWrite && admin && <button onClick={() => { close(); setBooking('new'); }}>{t('newBooking')}</button>}</div>
      <p>{t('ministersHint')}</p>
      <Loaded from={load}>{({ events, entries, bookings }) => {
        const entry = (o: Occurrence, role: Role) => entries.find((e) => mine(e, o, role) && Date.parse(e.occurrence) === o.regular);
        // Whoever did it last time is a good first guess.
        const before = (o: Occurrence, role: Role) => entries.find((e) => mine(e, o, role) && Date.parse(e.occurrence) < o.regular);
        const old = booking === 'new' ? null : booking;
        const last = chosen && !entry(chosen.event, chosen.role) ? before(chosen.event, chosen.role) : undefined;
        const days = [...new Set(events.map(({ event }) => Math.floor(event.start / DAY) * DAY))];
        return (
          <>
            {chosen && (
              <form className="block" onSubmit={(event) => { event.preventDefault(); if (person) act(() => put(chosen.event, chosen.role, person.id)); }}>
                <h2>{t(`role_${chosen.role}`)}</h2>
                <p>{tagOf(chosen.event.series.alliance_id)} {eventName(chosen.event.series, t)}, {d(new Date(chosen.event.start).toISOString())}</p>
                <PlayerPicker module="event_ministers" value={person} onChange={setPerson} />
                {!person && last && <button type="button" onClick={() => setPerson({ id: last.player_id, name: last.player_name, alliance_tag: null })}>{t('asLastTime', { name: last.player_name })}</button>}
                <div className="buttons">
                  <button className="primary" disabled={busy || !person}>{t('confirmMinister')}</button>
                  {entry(chosen.event, chosen.role) && <button type="button" disabled={busy} onClick={() => act(() => put(chosen.event, chosen.role, null))}>{t('removeMinister')}</button>}
                  <button type="button" onClick={close}>{t('cancel')}</button>
                </div>
              </form>
            )}
            {booking && (
              <form key={old?.id ?? 'new'} className="block" onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                if (person) act(() => rpc('save_minister_booking', { p_kingdom: KINGDOM, p_id: old?.id ?? null, p_data: {
                  role: form.get('role'), title: form.get('title'), player_id: person.id, starts_at: fromInput(form.get('start')), ends_at: fromInput(form.get('end')),
                } }));
              }}>
                <h2>{t(old ? 'editBooking' : 'newBooking')}</h2>
                <p>{t('bookingHint')}</p>
                <Field label={t('title')}><input name="title" required maxLength={80} defaultValue={old?.title} /></Field>
                <Field label={t('minister')}><select name="role" defaultValue={old?.role}>{ROLES.map((r) => <option key={r} value={r}>{t(`role_${r}`)}</option>)}</select></Field>
                <TimeInput name="start" label={t('start')} value={old?.starts_at ?? null} required />
                <TimeInput name="end" label={t('end')} value={old?.ends_at ?? null} required />
                <PlayerPicker module="event_ministers" value={person} onChange={setPerson} />
                <div className="buttons">
                  <button className="primary" disabled={busy || !person}>{t('save')}</button>
                  {old && <button type="button" disabled={busy} onClick={() => act(() => rpc('save_minister_booking', { p_kingdom: KINGDOM, p_id: old.id, p_data: null }))}>{t('removeBooking')}</button>}
                  <button type="button" onClick={close}>{t('cancel')}</button>
                </div>
              </form>
            )}
            {message}
            {bookings.length > 0 && (
              <>
                <h2>{t('bookings')}</h2>
                <ul className="changes">{bookings.map((b) => (
                  <li key={b.id}><time>{t('archiveUntil', { from: d(b.starts_at), to: d(b.ends_at) })}</time><span>{b.title}, {t(`role_${b.role}`)}: <strong>{b.player_name}</strong></span>
                    {canWrite && admin && <button onClick={() => { close(); setBooking(b); setPerson({ id: b.player_id, name: b.player_name, alliance_tag: null }); scrollTo(0, 0); }}>{t('edit')}</button>}</li>
                ))}</ul>
              </>
            )}
            {days.length === 0 && <p className="quiet">{t('noMinisterEvents')}</p>}
            {days.map((date) => (
              <section key={date}>
                <h2>{day(date)}</h2>
                <ul className="duty">{events.filter(({ event }) => Math.floor(event.start / DAY) * DAY === date).map(({ event: o, roles }) => (
                  <li key={`${o.series.id}/${o.regular}`}>
                    <div><time>{time(o.start)}</time> <Tag tag={tagOf(o.series.alliance_id)} /> {eventName(o.series, t)}</div>
                    {roles.length === 0 ? <p className="quiet">{t('noMinisterFree')}</p> : (
                      <dl>{roles.map((role) => {
                        const now = entry(o, role);
                        return (
                          <div key={role}><dt>{t(`role_${role}`)}</dt>
                            <dd>{now ? <strong>{now.player_name}</strong> : <span className="quiet">{t('open')}</span>}
                              {canWrite && now && <small className="quiet"> {now.player_id}</small>}
                              {canWrite && (admin || me?.alliance_id === o.series.alliance_id) && <button onClick={() => {
                                close(); setChosen({ event: o, role }); scrollTo(0, 0);
                                if (now) setPerson({ id: now.player_id, name: now.player_name, alliance_tag: null });
                              }}>{t(now ? 'edit' : 'assign')}</button>}
                            </dd></div>
                        );
                      })}</dl>
                    )}
                  </li>
                ))}</ul>
              </section>
            ))}
          </>
        );
      }}</Loaded>
    </>
  );
}
