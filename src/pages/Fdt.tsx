import { useEffect, useRef, useState } from 'react';
import { db, KINGDOM, ok, rpc } from '../api.ts';
import { errorKey, useT, type Key } from '../i18n.tsx';
import { levelName } from '../lib/construction.ts';
import {
  AVAILABILITY, cleanPlan, compareSignups, followers, LEGION_SIZE, legionName, members, NOTES_MAX, ROLES, teams, TIERS, tierName, tierTooHigh, TROOPS, usualTier,
  type Entry, type Legion, type Member, type Plan, type TyrantSignup,
} from '../lib/fdt.ts';
import { download, namesImage, notesImage, planImage } from '../planimage.ts';
import { Choice, downloadCsv, Field, fromInput, Loaded, Tag, TimeInput, useAction, useLoad } from '../ui.tsx';
import { PlayerLookup, remember, remembered, type SurveyPlayer } from './Survey.tsx';

interface TyrantEvent { id: number; starts_at: string; closes_at: string; published: (Plan & { players: Record<string, Entry & { name: string; tag: string | null; voice: boolean }> }) | null; published_at: string | null }

export function Fdt({ canRead, canWrite, admin }: { canRead: boolean; canWrite: boolean; admin: boolean }) {
  const { t, d, date } = useT();
  const load = useLoad(() => ok(db.from('fdt_events').select('id, starts_at, closes_at, published, published_at').eq('kingdom_id', KINGDOM).order('starts_at', { ascending: false })) as Promise<TyrantEvent[]>, []);
  const [chosen, setChosen] = useState<number | null>(null);
  const [form, setForm] = useState<TyrantEvent | 'new' | null>(null);
  const { run, busy, message } = useAction();
  const manage = canWrite && admin;
  return (
    <>
      <div className="title"><h1>Flamedragon Tyrant</h1>{manage && <button onClick={() => setForm('new')}>{t('newTyrant')}</button>}</div>
      <Loaded from={load}>{(events) => {
        const event = events.find((e) => e.id === chosen) ?? events[0];
        const old = form === 'new' ? null : form;
        const save = (id: number | null, starts: string | null, closes: string | null) => run(async () => { await rpc('save_fdt_event', { p_kingdom: KINGDOM, p_id: id, p_starts: starts, p_closes: closes }); setForm(null); load.reload(); }, t('saved'));
        const open = event && Date.now() < Date.parse(event.closes_at);
        return (
          <>
            {form && (
              <form key={old?.id ?? 'new'} className="block" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); save(old?.id ?? null, fromInput(data.get('start')), fromInput(data.get('close'))); }}>
                <h2>{t(old ? 'editTyrant' : 'newTyrant')}</h2>
                <TimeInput name="start" label={t('start')} value={old?.starts_at ?? null} required />
                <TimeInput name="close" label={t('signupEnds')} value={old?.closes_at ?? null} required />
                <div className="buttons">
                  <button className="primary" disabled={busy}>{t('save')}</button>
                  {old && <button type="button" disabled={busy} onClick={() => save(old.id, null, null)}>{t('deleteTyrant')}</button>}
                  <button type="button" onClick={() => setForm(null)}>{t('cancel')}</button>
                </div>
              </form>
            )}
            {message}
            {!event ? <p className="quiet">{t('noTyrant')}</p> : (
              <>
                {events.length > 1 && <Field label={t('event')}><select value={event.id} onChange={(e) => setChosen(Number(e.target.value))}>{events.map((e) => <option key={e.id} value={e.id}>{date(Date.parse(e.starts_at))} {new Date(e.starts_at).getUTCFullYear()}</option>)}</select></Field>}
                <p>{t('start')}: {d(event.starts_at)}. {t('signUp')}: {t(open ? 'openUntil' : 'closedSince', { date: d(event.closes_at) })}. {manage && <button onClick={() => { setForm(event); scrollTo(0, 0); }}>{t('edit')}</button>}</p>
                {event.published && <Published plan={event.published} />}
                {(open || canWrite) && <><h2>{t('signUp')}</h2><SignupForm key={event.id} event={event.id} /></>}
                {canRead && <Planner key={`planner${event.id}`} event={event} canWrite={canWrite} reload={load.reload} />}
              </>
            )}
          </>
        );
      }}</Loaded>
    </>
  );
}

function Published({ plan }: { plan: NonNullable<TyrantEvent['published']> }) {
  const { t } = useT();
  const clean = cleanPlan(plan);
  const all: Member[] = Object.entries(plan.players).map(([id, p]) => ({ ...clean.players[id]!, id: Number(id), name: p.name, tag: p.tag, voice: p.voice }))
    .sort((a, b) => Number(b.voice) - Number(a.voice) || a.name.localeCompare(b.name));
  return <><h2>{t('battlePlan')}</h2><Board plan={clean} all={all} /></>;
}

function Board({ plan, all }: { plan: Plan; all: Member[] }) {
  const { t } = useT();
  const list = (own: Member[]) => (own.length === 0 ? <p className="quiet">–</p> : <ol>{own.map((m) => <li key={m.id}>{m.name}{m.voice && <i className="voice" title={t('inVoice')} />}{m.heroes && <small className="quiet"> {m.heroes}</small>}</li>)}</ol>);
  return (
    <div className="legions">
      {([1, 2] as const).map((legion) => {
        const x = teams(all, legion);
        if (!x.size) return null;
        return (
          <section key={legion}>
            <h3>{legionName(plan, legion)} <small className={x.size > LEGION_SIZE ? 'bad' : 'quiet'}>{x.size} / {LEGION_SIZE}</small></h3>
            {([['palace', x.palace], ['aerie', x.aerie]] as const).map(([name, groups]) => (
              <div key={name} className={`team ${name}`}>
                <h4>{t(`team_${name}`)}</h4>
                {groups.length === 0 && <p className="quiet">{t('noLead')}</p>}
                {groups.map(({ lead, joiners }) => <div key={lead.id}><strong>{lead.name}</strong>{lead.voice && <i className="voice" title={t('inVoice')} />}{lead.boost && <small className="quiet"> {t('petBoost')}: {lead.boost}</small>}{list(joiners)}</div>)}
              </div>
            ))}
            <div className="team pyro"><h4>Pyro</h4><strong>{t('captains')}</strong>{list(x.captains)}<strong>{t('squad')}</strong>{list(x.squad)}</div>
            {x.lost.length > 0 && <p className="quiet">{t('withoutLead')}: {x.lost.map((m) => m.name).join(', ')}</p>}
            {x.idle.length > 0 && <p className="quiet">{t('withoutRole')}: {x.idle.map((m) => m.name).join(', ')}</p>}
          </section>
        );
      })}
      {plan.notes && <section><h3>{t('notes')}</h3><p className="notes">{plan.notes}</p></section>}
    </div>
  );
}

type Answers = Pick<TyrantSignup, 'infantry' | 'cavalry' | 'archers'> & { availability: string; voice: string };

function SignupForm({ event }: { event: number }) {
  const { t } = useT();
  const { run, busy, message } = useAction();
  const [player, setPlayer] = useState<SurveyPlayer | null>(null);
  const [answers, setAnswers] = useState<Answers | null>(null);
  const [known, setKnown] = useState(false);
  const key = (id: number) => `fdt/${event}/${id}`;
  const choose = (found: SurveyPlayer | null) => {
    const tier = usualTier(found?.town_center ?? null);
    const before = found && remembered<Answers>(key(found.id));
    setPlayer(found);
    setKnown(Boolean(before));
    setAnswers(found && (before ?? { infantry: tier, cavalry: tier, archers: tier, availability: '', voice: '' }));
  };
  const radio = (name: 'availability' | 'voice', value: string, label: string) => (
    <label key={value} className="check"><input type="radio" name={name} value={value} required checked={answers![name] === value} onChange={() => setAnswers({ ...answers!, [name]: value })} />{label}</label>
  );
  return (
    <div className="survey">
      <PlayerLookup player={player} onChange={choose} />
      {player && answers && (
        <form onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await rpc('save_fdt_signup', { p_event: event, p_player: player.id, p_data: { ...answers, voice: answers.voice === 'yes' } });
            remember(key(player.id), answers);
            setKnown(true);
            dispatchEvent(new Event('fdt-signup'));
          }, t('signupSaved'));
        }}>
          <fieldset>
            <legend>{t('troopTiers')}</legend>
            <p className="quiet">{t('troopTiersHint')}</p>
            <div className="amounts">{TROOPS.map((troop) => (
              <Field key={troop} label={t(`troop_${troop}`)} hint={tierTooHigh(answers[troop], player.town_center) ? t('tierTooHigh') : undefined}>
                <select required value={answers[troop]} onChange={(e) => setAnswers({ ...answers, [troop]: e.target.value })}>
                  <option value="">{t('choose')}</option>{TIERS.map((tier) => <option key={tier} value={tier}>{tierName(tier)}</option>)}
                </select>
              </Field>
            ))}</div>
          </fieldset>
          <fieldset><legend>{t('howLong')}</legend>{AVAILABILITY.map((x) => radio('availability', x, t(`avail_${x}`)))}</fieldset>
          <fieldset><legend>{t('voiceQuestion')}</legend>{radio('voice', 'yes', t('yes'))}{radio('voice', 'no', t('no'))}</fieldset>
          <div className="buttons">
            <button className="primary" disabled={busy}>{t('saveSignup')}</button>
            {known && <button type="button" disabled={busy} onClick={() => run(async () => {
              await rpc('save_fdt_signup', { p_event: event, p_player: player.id, p_data: null });
              localStorage.removeItem(key(player.id));
              setKnown(false);
              dispatchEvent(new Event('fdt-signup'));
            }, t('signupRemoved'))}>{t('removeSignup')}</button>}
          </div>
          {message}
        </form>
      )}
    </div>
  );
}

function Planner({ event, canWrite, reload }: { event: TyrantEvent; canWrite: boolean; reload: () => void }) {
  const { t, d } = useT();
  const load = useLoad(async () => {
    const [signups, plan] = await Promise.all([
      ok(db.from('fdt_signups').select('player_id, player_name, alliance_tag, town_center, mystic_score, infantry, cavalry, archers, availability, voice, created_at').eq('event_id', event.id).limit(1000)) as Promise<TyrantSignup[]>,
      ok(db.from('fdt_plans').select('plan, revision, updated_at').eq('event_id', event.id)) as Promise<SavedPlan[]>,
    ]);
    return { signups: signups.sort(compareSignups), saved: plan[0] };
  }, [event.id]);
  // A new sign-up shows up here at once, without touching a plan that is being edited.
  useEffect(() => { addEventListener('fdt-signup', load.reload); return () => removeEventListener('fdt-signup', load.reload); }, [load.reload]);
  const [view, setView] = useState<'list' | 'plan'>('list');
  return (
    <Loaded from={load}>{({ signups, saved }) => (
      <>
        <h2>{t('signupsAndPlan')}</h2>
        <p>{t('tyrantCount', { n: signups.length })} {AVAILABILITY.map((x) => `${t(`avail_${x}`)}: ${signups.filter((s) => s.availability === x).length}`).join(', ')}.</p>
        <Choice label={t('signupsAndPlan')} value={view} options={[{ value: 'list', label: t('signups') }, { value: 'plan', label: t('planner') }]} onChange={setView} />
        {view === 'list' && <SignupTable signups={signups} />}
        {/* Stays in place behind the list, because it knows which version of the plan it is working on. */}
        <div hidden={view === 'list'}><PlanEditor event={event} signups={signups} saved={saved} savedAt={saved ? d(saved.updated_at) : null} canWrite={canWrite} published={reload} refresh={load.reload} /></div>
      </>
    )}</Loaded>
  );
}

function SignupTable({ signups }: { signups: TyrantSignup[] }) {
  const { t, n, d } = useT();
  const [alliance, setAlliance] = useState('');
  if (!signups.length) return <p className="quiet">{t('noSignups')}</p>;
  const tags = [...new Set(signups.map((s) => s.alliance_tag ?? ''))].sort();
  const shown = signups.filter((s) => !alliance || s.alliance_tag === alliance);
  return (
    <>
      <div className="filters">
        <select aria-label={t('alliance')} value={alliance} onChange={(e) => setAlliance(e.target.value)}><option value="">{t('allAlliances')}</option>{tags.filter(Boolean).map((x) => <option key={x}>{x}</option>)}</select>
        <button onClick={() => downloadCsv('flamedragon-tyrant', [['Player ID', 'Name', 'Alliance', 'Voice chat', 'TC', 'Infantry', 'Cavalry', 'Archers', 'Mystic Trial', 'Availability', 'Signed up (UTC)'],
          ...shown.map((s) => [s.player_id, s.player_name, s.alliance_tag, s.voice ? 'yes' : 'no', s.town_center ? levelName(s.town_center) : null, ...TROOPS.map((x) => tierName(s[x])), s.mystic_score, s.availability, s.created_at.slice(0, 16)])])}>{t('exportCsv')}</button>
      </div>
      {AVAILABILITY.map((x) => {
        const own = shown.filter((s) => s.availability === x);
        return own.length > 0 && (
          <section key={x}>
            <h3>{t(`avail_${x}`)} <small className="quiet">{own.length}</small></h3>
            <div className="scroll"><table>
              <thead><tr><th>#</th><th>{t('name')}</th><th>{t('alliance')}</th><th>{t('voiceChat')}</th><th>TC</th>{TROOPS.map((y) => <th key={y}>{t(`troop_${y}`)}</th>)}<th className="number">Mystic Trial</th><th>{t('signedUp')}</th></tr></thead>
              <tbody>{own.map((s, i) => (
                <tr key={s.player_id}><td>{i + 1}</td><td>{s.player_name}<small className="quiet"> {s.player_id}</small></td><td><Tag tag={s.alliance_tag} /></td><td>{t(s.voice ? 'yes' : 'no')}</td>
                  <td>{s.town_center ? levelName(s.town_center) : '–'}</td>{TROOPS.map((y) => <td key={y}>{tierName(s[y])}{tierTooHigh(s[y], s.town_center) && ' ⚠'}</td>)}<td className="number">{n(s.mystic_score)}</td><td>{d(s.created_at)}</td></tr>
              ))}</tbody>
            </table></div>
          </section>
        );
      })}
    </>
  );
}

interface SavedPlan { plan: Plan; revision: number; updated_at: string }
interface EditorProps { event: TyrantEvent; signups: TyrantSignup[]; saved?: SavedPlan; savedAt: string | null; canWrite: boolean; published: () => void; refresh: () => void }

function PlanEditor({ event, signups, saved, savedAt, canWrite, published, refresh }: EditorProps) {
  const { t } = useT();
  const { run, busy, message } = useAction();
  const [plan, setPlan] = useState(() => cleanPlan(saved?.plan ?? null));
  const [filter, setFilter] = useState<'all' | 'none' | '1' | '2'>('all');
  const [state, setState] = useState<{ kind: 'idle' | 'saving' | 'saved' | 'failed'; error?: Key }>({ kind: 'idle' });
  // Changes are saved by themselves shortly after the last one, one request at a time.
  const box = useRef({ plan, saved: plan, revision: saved?.revision ?? 0, timer: 0, running: null as Promise<void> | null, conflict: false });
  const store = (): Promise<void> => {
    const b = box.current;
    clearTimeout(b.timer);
    if (b.running) return b.running.then(store);
    if (b.plan === b.saved || b.conflict) return Promise.resolve();
    const sent = b.plan;
    b.running = rpc<number>('save_fdt_plan', { p_event: event.id, p_plan: sent, p_revision: b.revision }).then((next) => {
      b.revision = next; b.saved = sent;
      setState({ kind: 'saved' });
    }, (error) => {
      const key = errorKey(error);
      b.conflict = key === 'err_plan_changed';
      setState({ kind: 'failed', error: key });
      throw error;
    }).finally(() => { b.running = null; });
    return b.running;
  };
  const change = (next: Partial<Plan>) => {
    const b = box.current;
    b.plan = cleanPlan({ ...b.plan, ...next });
    setPlan(b.plan);
    if (b.conflict) return;
    setState({ kind: 'saving' });
    clearTimeout(b.timer);
    b.timer = window.setTimeout(() => { store().catch(() => {}); }, 1200);
  };
  // Takes over what others have saved in the meantime.
  const restart = () => {
    const b = box.current;
    if (b.plan !== b.saved && !confirm(t('reloadLoses'))) return;
    clearTimeout(b.timer);
    run(async () => {
      await b.running?.catch(() => {});
      const [now] = await ok(db.from('fdt_plans').select('plan, revision, updated_at').eq('event_id', event.id)) as SavedPlan[];
      b.plan = b.saved = cleanPlan(now?.plan ?? null);
      b.revision = now?.revision ?? 0;
      b.conflict = false;
      setPlan(b.plan);
      setState({ kind: now ? 'saved' : 'idle' });
      refresh();
    });
  };
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (box.current.plan !== box.current.saved) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    // Leaving the page inside the hub must not lose the last change.
    return () => { removeEventListener('beforeunload', warn); store().catch(() => {}); };
  }, []);

  const put = (id: number, entry: Entry | null) => {
    const old = plan.players[id];
    const lost = old && (old.role === 'palace' || old.role === 'aerie') && (!entry || entry.legion !== old.legion || (entry.role !== 'palace' && entry.role !== 'aerie')) ? followers(plan, id) : 0;
    if (lost && !confirm(t('joinersLoseLead', { n: lost }))) return;
    const { [id]: _, ...rest } = plan.players;
    change({ players: entry ? { ...rest, [id]: entry } : rest });
  };
  const all = members(plan, signups);
  const size = (legion: Legion) => all.filter((m) => m.legion === legion).length;
  const shown = signups.filter((s) => filter === 'all' || String(plan.players[s.player_id]?.legion ?? 'none') === filter);
  const image = (make: () => HTMLCanvasElement, name: string) => run(() => download(make, `flamedragon-${name}`));
  const file = (legion: Legion) => `legion-${legion}`;
  return (
    <div className="planner">
      <div className="amounts">{([0, 1] as const).map((i) => (
        <Field key={i} label={t('legionName', { n: i + 1 })}><input maxLength={24} value={plan.legions[i]} placeholder={`Legion ${i + 1}`} disabled={!canWrite} onChange={(e) => change({ legions: i ? [plan.legions[0], e.target.value] : [e.target.value, plan.legions[1]] })} /></Field>
      ))}</div>
      <p><strong className={size(1) > LEGION_SIZE ? 'bad' : ''}>{legionName(plan, 1)}: {size(1)} / {LEGION_SIZE}</strong>, <strong className={size(2) > LEGION_SIZE ? 'bad' : ''}>{legionName(plan, 2)}: {size(2)} / {LEGION_SIZE}</strong>, {t('notPlaced')}: {signups.length - all.length}</p>
      <div className="buttons">
        {([1, 2] as const).map((l) => <button key={l} disabled={busy || !size(l)} onClick={() => image(() => planImage(plan, all, l), file(l))}>{t('image')}: {legionName(plan, l)}</button>)}
        {([1, 2] as const).map((l) => <button key={l} disabled={busy || !size(l)} onClick={() => image(() => namesImage(plan, all, l), `names-${file(l)}`)}>{t('imageNames')}: {legionName(plan, l)}</button>)}
        <button disabled={busy || !all.length} onClick={() => image(() => namesImage(plan, all), 'names')}>{t('imageNames')}: {t('bothLegions')}</button>
        <button disabled={busy || !plan.notes} onClick={() => image(() => notesImage(plan.notes), 'notes')}>{t('image')}: {t('notes')}</button>
      </div>
      {canWrite && (
        <div className="buttons">
          <button className="primary" disabled={busy || !all.length} onClick={() => run(async () => { await store(); if (box.current.conflict) throw new Error('plan_changed'); await rpc('publish_fdt_plan', { p_event: event.id, p_on: true }); published(); }, t('planPublished'))}>{t(event.published ? 'publishAgain' : 'publishPlan')}</button>
          {event.published && <button disabled={busy} onClick={() => run(async () => { await rpc('publish_fdt_plan', { p_event: event.id, p_on: false }); published(); }, t('planWithdrawn'))}>{t('withdrawPlan')}</button>}
          <button className="plain" disabled={busy} onClick={restart}>{t('reloadPlan')}</button>
        </div>
      )}
      {message}
      <p className={state.kind === 'failed' ? 'notice bad' : 'quiet'} role="status">{state.kind === 'failed' ? t(state.error!) : state.kind === 'saving' ? t('savingSoon') : state.kind === 'saved' ? t('draftSaved') : savedAt ? t('draftFrom', { date: savedAt }) : t('nothingSaved')}</p>
      <Field label={t('notes')} hint={t('notesHint')}><textarea rows={8} maxLength={NOTES_MAX} value={plan.notes} disabled={!canWrite} onChange={(e) => change({ notes: e.target.value })} /></Field>
      <div className="planner-columns">
        <div>
          <div className="filter-chips" role="group" aria-label={t('show')}>{([['all', t('all'), signups.length], ['none', t('notPlaced'), signups.length - all.length], ['1', legionName(plan, 1), size(1)], ['2', legionName(plan, 2), size(2)]] as const)
            .map(([value, label, count]) => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label} ({count})</button>)}</div>
          {shown.length === 0 && <p className="quiet">{t('noSignups')}</p>}
          {AVAILABILITY.map((x) => {
            const own = shown.filter((s) => s.availability === x);
            return own.length > 0 && <section key={x}><h3>{t(`avail_${x}`)} <small className="quiet">{own.length}</small></h3>{own.map((s) => <Card key={s.player_id} signup={s} plan={plan} all={all} canWrite={canWrite} put={(e) => put(s.player_id, e)} />)}</section>;
          })}
        </div>
        <aside><Board plan={{ ...plan, notes: '' }} all={all} /></aside>
      </div>
    </div>
  );
}

function Card({ signup: s, plan, all, canWrite, put }: { signup: TyrantSignup; plan: Plan; all: Member[]; canWrite: boolean; put: (entry: Entry | null) => void }) {
  const { t, n } = useT();
  const entry = plan.players[s.player_id];
  const lead = entry?.role === 'palace' || entry?.role === 'aerie';
  const groups = entry && teams(all, entry.legion);
  const pick = (label: string, on: boolean, onClick: () => void, className = '') => <button key={label} className={className} aria-pressed={on} disabled={!canWrite} onClick={onClick}>{label}</button>;
  return (
    <article className={`card ${entry?.role ?? ''}`}>
      <p><strong>{s.player_name}</strong> <Tag tag={s.alliance_tag} /> <span className="quiet">TC {s.town_center ? levelName(s.town_center) : '–'}, {t(s.voice ? 'inVoice' : 'notInVoice')}, Mystic {n(s.mystic_score)}<br />{TROOPS.map((x) => `${t(`troop_${x}`)} ${tierName(s[x])}`).join(', ')}</span></p>
      <div role="group" aria-label={t('legion')}>
        {([1, 2] as const).map((l) => pick(legionName(plan, l), entry?.legion === l, () => { if (entry?.legion !== l) put({ ...entry, legion: l }); }))}
        {pick(t('notPlaced'), !entry, () => { if (entry) put(null); })}
      </div>
      {entry && <div role="group" aria-label={t('role')}>{ROLES.map((r) => pick(t(`tyrant_${r}`), entry.role === r, () => put({ ...entry, role: entry.role === r ? undefined : r }), r))}</div>}
      {entry && lead && <Field label={`${t('petBoost')} (UTC)`}><input maxLength={20} placeholder="12 UTC" value={entry.boost ?? ''} disabled={!canWrite} onChange={(e) => put({ ...entry, boost: e.target.value })} /></Field>}
      {entry?.role === 'joiner' && groups && (
        <div className="amounts">
          <Field label={t('joins')}><select value={entry.lead ?? ''} disabled={!canWrite} onChange={(e) => put({ ...entry, lead: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">{t('chooseLead')}</option>
            {([['palace', groups.palace], ['aerie', groups.aerie]] as const).map(([name, list]) => list.length > 0 && <optgroup key={name} label={t(`team_${name}`)}>{list.map((g) => <option key={g.lead.id} value={g.lead.id}>{g.lead.name} ({g.joiners.length})</option>)}</optgroup>)}
          </select></Field>
          <Field label={t('joinerHeroes')}><input maxLength={40} placeholder="Amane / Hilde" value={entry.heroes ?? ''} disabled={!canWrite} onChange={(e) => put({ ...entry, heroes: e.target.value })} /></Field>
        </div>
      )}
    </article>
  );
}
