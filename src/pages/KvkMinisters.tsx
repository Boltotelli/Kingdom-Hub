import { useState } from 'react';
import { db, KINGDOM, ok, rpc } from '../api.ts';
import { useT, type Key } from '../i18n.tsx';
import { DAY } from '../lib/calendar.ts';
import { BUILDINGS, constructionPoints, levelName, levelsFit, levelsFor } from '../lib/construction.ts';
import { allocate, ranking, slotRanges, slotTime, type MinisterDay, type Place, type Ranked, type Signup } from '../lib/kvkministers.ts';
import { Choice, downloadCsv, Field, fromInput, Loaded, Tag, TimeInput, useAction, useLoad } from '../ui.tsx';
import { PlayerLookup, remember, remembered, type SurveyPlayer } from './Survey.tsx';

interface Round { round: string; opens_at: string; days: { day: MinisterDay; closes_at: string }[] }
interface Slot { round: string; day: MinisterDay; slot: number; player_id: number; player_name: string; alliance_tag: string | null }
interface Answer { slots: number[]; amounts: Record<string, string> }
const FIELDS: Record<MinisterDay, string[]> = { 1: ['truegold', 'tempered', 'speedups', 'speed'], 2: ['speedups', 'dust'], 4: ['speedups'] };
const ALL_DAYS: MinisterDay[] = [1, 2, 4];
const TIMES = Array.from({ length: 48 }, (_, slot) => slot);

export function KvkMinisters({ canRead, canWrite, admin }: { canRead: boolean; canWrite: boolean; admin: boolean }) {
  const { t, d, date } = useT();
  const load = useLoad(async () => {
    const round = await rpc<Round | null>('kvk_minister_round', { p_kingdom: KINGDOM });
    const slots = await ok(db.from('kvk_minister_slots').select('round, day, slot, player_id, player_name, alliance_tag')
      .eq('kingdom_id', KINGDOM).order('round', { ascending: false }).order('day').order('slot').limit(1000)) as Slot[];
    const signups = !round || !canRead ? [] : (await Promise.all(ALL_DAYS.map((day) => ok(db.from('kvk_minister_signups')
      .select('day, player_id, player_name, alliance_tag, town_center, amounts, slots, created_at').eq('kingdom_id', KINGDOM).eq('round', round.round).eq('day', day))))).flat() as Signup[];
    return { round, slots, signups };
  }, [canRead]);
  return (
    <>
      <h1>{t('mod_kvk_ministers')}</h1>
      <Loaded from={load}>{({ round, slots, signups }) => {
        if (!round) return <p className="quiet">{t('noKvkDate')}</p>;
        const now = Date.now();
        const start = Date.parse(round.round);
        const opened = now >= Date.parse(round.opens_at);
        const open = round.days.filter((x) => canWrite || opened && now < Date.parse(x.closes_at));
        const current = slots.filter((s) => Date.parse(s.round) === start);
        const past = [...new Set(slots.map((s) => s.round))].filter((r) => Date.parse(r) !== start);
        return (
          <>
            <p>{t('kvkMinistersHint', { date: date(start) })}</p>
            <ul className="plain-list">
              {!opened && <li>{t('signupOpens', { date: d(round.opens_at) })}</li>}
              {opened && round.days.map((x) => <li key={x.day}>{t(`kvkDay_${x.day}`)}: {t(now < Date.parse(x.closes_at) ? 'openUntil' : 'closedSince', { date: d(x.closes_at) })}</li>)}
            </ul>
            <h2>{t('confirmedTimes')}</h2>
            {current.length === 0 ? <p className="quiet">{t('noPlanYet')}</p> : <Schedule slots={current} start={start} />}
            {open.length > 0 && <><h2>{t('signUp')}</h2><SignupForm round={round} days={open.map((x) => x.day)} onSaved={load.reload} /></>}
            {canRead && <Planning key={round.round} signups={signups} slots={current} days={round.days.map((x) => x.day)} canWrite={canWrite} reload={load.reload} />}
            {canWrite && admin && <Days round={round} reload={load.reload} />}
            {past.length > 0 && <><h2>{t('pastPlans')}</h2>{past.map((r) => <details key={r}><summary>KvK {date(Date.parse(r))}</summary><Schedule slots={slots.filter((s) => s.round === r)} start={Date.parse(r)} /></details>)}</>}
          </>
        );
      }}</Loaded>
    </>
  );
}

function Schedule({ slots, start }: { slots: Slot[]; start: number }) {
  const { t, day } = useT();
  return (
    <div className="minister-times">{ALL_DAYS.filter((x) => slots.some((s) => s.day === x)).map((x) => (
      <section key={x}>
        <h3>{t(`kvkDay_${x}`)}<small className="quiet"> {day(start + (x - 1) * DAY)}</small></h3>
        <ol>{slots.filter((s) => s.day === x).map((s) => <li key={s.slot}><time>{slotTime(s.slot)}–{slotTime(s.slot + 1)}</time><span>{s.player_name}</span><Tag tag={s.alliance_tag} /></li>)}</ol>
      </section>
    ))}</div>
  );
}

function SignupForm({ round, days, onSaved }: { round: Round; days: MinisterDay[]; onSaved: () => void }) {
  const { t, n } = useT();
  const { run, busy, message } = useAction();
  const [player, setPlayer] = useState<SurveyPlayer | null>(null);
  const [answers, setAnswers] = useState<Partial<Record<MinisterDay, Answer>>>({});
  const [points, setPoints] = useState<number | null>(null);
  const key = (id: number) => `kvk/${round.round}/${id}`;
  const answer = (day: MinisterDay): Answer => answers[day] ?? { slots: [], amounts: {} };
  const change = (day: MinisterDay, part: Partial<Answer>) => { setPoints(null); setAnswers((old) => ({ ...old, [day]: { ...(old[day] ?? { slots: [], amounts: {} }), ...part } })); };
  const used = days.filter((day) => answer(day).slots.length > 0);
  const level = player?.town_center ?? 0;

  const save = () => run(async () => {
    // A day that was left empty only takes back a sign-up made on this device. It says nothing about one from elsewhere.
    const before = remembered<typeof answers>(key(player!.id));
    const list = days.filter((day) => answer(day).slots.length > 0 || before?.[day]?.slots.length).map((day) => ({ day, slots: answer(day).slots, amounts: Object.fromEntries(
      Object.entries(answer(day).amounts).filter(([, value]) => value !== '').map(([name, value]) => [name, Number(value)])) }));
    if (!list.length) throw new Error('times_missing');
    const one = list.find((x) => x.day === 1 && x.slots.length > 0);
    if (one && !levelsFit(level, one.amounts)) throw new Error('levels_wrong');
    await rpc('save_kvk_signup', { p_kingdom: KINGDOM, p_player: player!.id, p_days: list });
    remember(key(player!.id), answers);
    if (one) setPoints(constructionPoints(level, one.amounts as unknown as Parameters<typeof constructionPoints>[1], one.amounts));
    onSaved();
  }, t(used.length ? 'signupSaved' : 'signupRemoved'));

  return (
    <div className="survey">
      <PlayerLookup player={player} onChange={(found) => { setPlayer(found); setPoints(null); setAnswers(found ? remembered(key(found.id)) ?? {} : {}); }} />
      {player && (
        <form onSubmit={(event) => { event.preventDefault(); save(); }}>
          <p className="quiet">{t('kvkSignupHint')}</p>
          {days.map((day) => {
            const { slots, amounts } = answer(day);
            const needed = slots.length > 0;
            const amount = (name: string) => ({ value: amounts[name] ?? '', onChange: (e: { target: { value: string } }) => change(day, { amounts: { ...amounts, [name]: e.target.value } }) });
            return (
              <fieldset key={day}>
                <legend>{t(`kvkDay_${day}`)}</legend>
                <div className="amounts">{FIELDS[day].map((name) => (
                  <Field key={name} label={t((name === 'speedups' ? `speedups_${day}` : `amount_${name}`) as Key)}>
                    <input type="number" min={0} max={name === 'speed' ? 1000 : 100_000_000} step="any" inputMode="decimal" required={needed && name !== 'speed'} {...amount(name)} />
                  </Field>
                ))}</div>
                {day === 1 && level >= 35 && (
                  <details open={level >= 70 || undefined}>
                    <summary>{t('buildingLevels')}</summary>
                    <p className="quiet">{t(level >= 70 ? 'buildingLevelsNeeded' : 'buildingLevelsHint', { level: levelName(level) })}</p>
                    <div className="amounts">{BUILDINGS.map((building) => (
                      <Field key={building} label={t(`building_${building}`)}>
                        <select required={needed && level >= 70} {...amount(building)}>
                          <option value="">{t('notGiven')}</option>
                          {levelsFor(building, level).reverse().map((x) => <option key={x} value={x}>{levelName(x)}</option>)}
                        </select>
                      </Field>
                    ))}</div>
                  </details>
                )}
                <p className="times-head"><strong>{t('whenFree')}</strong> <span className="quiet">{needed ? `${slotRanges(slots)} UTC` : t('noTimes')}</span></p>
                <div className="times">{TIMES.map((slot) => (
                  <label key={slot}><input type="checkbox" checked={slots.includes(slot)} onChange={(e) => change(day, { slots: e.target.checked ? [...slots, slot] : slots.filter((s) => s !== slot) })} /><span>{slotTime(slot)}</span></label>
                ))}</div>
                <div className="buttons">
                  <button type="button" onClick={() => change(day, { slots: TIMES })}>{t('allTimes')}</button>
                  <button type="button" onClick={() => change(day, { slots: [] })}>{t('noneOfThem')}</button>
                  {days.filter((other) => other !== day && answer(other).slots.length > 0).map((other) => (
                    <button key={other} type="button" onClick={() => change(day, { slots: answer(other).slots })}>{t('timesLike', { day: t(`kvkDay_${other}`) })}</button>
                  ))}
                </div>
              </fieldset>
            );
          })}
          <button className="primary" disabled={busy}>{t('saveSignup')}</button>
          {message}
          {points !== null && <p>{t('yourPoints', { points: n(points) })}</p>}
        </form>
      )}
    </div>
  );
}

function Planning({ signups, slots, days, canWrite, reload }: { signups: Signup[]; slots: Slot[]; days: MinisterDay[]; canWrite: boolean; reload: () => void }) {
  const { t } = useT();
  const action = useAction();
  const [day, setDay] = useState<MinisterDay>(days[0]!);
  const shown = days.includes(day) ? day : days[0]!;
  const published = slots.filter((s) => s.day === shown);
  return (
    <>
      <h2>{t('planning')}</h2>
      {days.length > 1 && <Choice label={t('planning')} value={String(shown)} options={days.map((x) => ({ value: String(x), label: t(`kvkDay_${x}`) }))} onChange={(x) => setDay(Number(x) as MinisterDay)} />}
      <DayPlan key={`${shown}/${published.map((s) => `${s.slot}:${s.player_id}`).join()}`} day={shown} signups={signups.filter((s) => s.day === shown)} published={published} canWrite={canWrite} reload={reload} action={action} />
    </>
  );
}

interface DayPlanProps { day: MinisterDay; signups: Signup[]; published: Slot[]; canWrite: boolean; reload: () => void; action: ReturnType<typeof useAction> }

function DayPlan({ day, signups, published, canWrite, reload, action: { run, busy, message } }: DayPlanProps) {
  const { t, n } = useT();
  const saved: Place[] = published.map(({ slot, player_id }) => ({ slot, player_id }));
  const [plan, setPlan] = useState(saved);
  const ranked = ranking(signups);
  const who = (id: number): Pick<Ranked, 'player_name' | 'alliance_tag'> & Partial<Ranked> => ranked.find((r) => r.player_id === id) ?? published.find((s) => s.player_id === id)!;
  const waiting = ranked.filter((r) => !plan.some((p) => p.player_id === r.player_id));
  const changed = JSON.stringify(plan) !== JSON.stringify(saved);
  // Whoever already has a time swaps with the person who is there.
  const put = (slot: number, player: number | null) => setPlan((old) => {
    const from = old.find((p) => p.player_id === player)?.slot;
    const there = old.find((p) => p.slot === slot);
    const rest = old.filter((p) => p.slot !== slot && p.player_id !== player);
    if (player !== null) rest.push({ slot, player_id: player });
    if (player !== null && from !== undefined && there) rest.push({ slot: from, player_id: there.player_id });
    return rest.sort((a, b) => a.slot - b.slot);
  });
  // English, because it is meant for the game chat.
  const text = plan.map((p) => `${slotTime(p.slot)} ${who(p.player_id).player_name}`).join('\n');
  return (
    <>
      <p>{t(`rankHint_${day}`)} {t('planCount', { filled: plan.length, signups: signups.length, waiting: waiting.length })}</p>
      <div className="buttons">
        {canWrite && <>
          <button disabled={busy || !signups.length} onClick={() => setPlan(allocate(ranked))}>{t('suggestPlan')}</button>
          <button disabled={busy || !waiting.length} onClick={() => setPlan(allocate(ranked, plan))}>{t('fillFree')}</button>
          <button className="primary" disabled={busy || !changed} onClick={() => run(async () => { await rpc('save_kvk_plan', { p_kingdom: KINGDOM, p_day: day, p_plan: plan.map((p) => ({ slot: p.slot, player: p.player_id })) }); reload(); }, t('saved'))}>{t('publishPlan')}</button>
          {changed && <button className="plain" onClick={() => setPlan(saved)}>{t('discardChanges')}</button>}
        </>}
        <button disabled={!plan.length} onClick={() => run(() => navigator.clipboard.writeText(text), t('copied'))}>{t('copyTimes')}</button>
        <button disabled={!signups.length} onClick={() => downloadCsv(`kvk-ministers-day-${day}`, [
          ['Rank', 'Player ID', 'Name', 'Alliance', 'Score', 'Slot (UTC)', 'Available (UTC)', ...FIELDS[day], ...(day === 1 ? BUILDINGS : [])],
          ...ranked.map((r, i) => { const place = plan.find((p) => p.player_id === r.player_id);
            return [i + 1, r.player_id, r.player_name, r.alliance_tag, r.score, place ? slotTime(place.slot) : null, slotRanges(r.slots), ...[...FIELDS[day], ...(day === 1 ? BUILDINGS : [])].map((f) => r.amounts[f] ?? null)]; }),
        ])}>{t('exportCsv')}</button>
      </div>
      {message}
      {changed && <p className="quiet" role="status">{t('notPublished')}</p>}
      {signups.length === 0 && plan.length === 0 ? <p className="quiet">{t('noSignups')}</p> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('time')}</th><th>{t('name')}</th><th>{t('alliance')}</th><th className="number">{t(day === 1 ? 'points' : 'speedupDays')}</th></tr></thead>
          <tbody>{TIMES.map((slot) => {
            const place = plan.find((p) => p.slot === slot);
            const person = place && who(place.player_id);
            return (
              <tr key={slot}>
                <td>{slotTime(slot)}–{slotTime(slot + 1)}</td>
                <td>{!canWrite ? person?.player_name ?? <span className="quiet">{t('free')}</span> : (
                  <select aria-label={slotTime(slot)} value={place?.player_id ?? ''} onChange={(e) => put(slot, e.target.value ? Number(e.target.value) : null)}>
                    <option value="">{t('free')}</option>
                    {place && !ranked.some((r) => r.player_id === place.player_id) && <option value={place.player_id}>{person!.player_name}</option>}
                    <optgroup label={t('canThen')}>{ranked.filter((r) => r.slots.includes(slot)).map((r) => <option key={r.player_id} value={r.player_id}>{r.player_name}</option>)}</optgroup>
                    <optgroup label={t('cannotThen')}>{ranked.filter((r) => !r.slots.includes(slot)).map((r) => <option key={r.player_id} value={r.player_id}>{r.player_name}</option>)}</optgroup>
                  </select>
                )}</td>
                <td>{person && <Tag tag={person.alliance_tag} />}</td>
                <td className="number">{person?.score === undefined ? '' : n(person.score)}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {waiting.length > 0 && (
        <>
          <h3>{t('waitingList')}</h3>
          <div className="scroll"><table>
            <thead><tr><th>{t('name')}</th><th>{t('alliance')}</th><th className="number">{t(day === 1 ? 'points' : 'speedupDays')}</th><th>{t('whenFree')}</th></tr></thead>
            <tbody>{waiting.map((r) => <tr key={r.player_id}><td>{r.player_name}<small className="quiet"> {r.player_id}</small></td><td><Tag tag={r.alliance_tag} /></td><td className="number">{n(r.score)}</td><td>{slotRanges(r.slots)}</td></tr>)}</tbody>
          </table></div>
        </>
      )}
    </>
  );
}

function Days({ round, reload }: { round: Round; reload: () => void }) {
  const { t } = useT();
  const { run, busy, message } = useAction();
  const [chosen, setChosen] = useState(round.days.map((x) => x.day));
  // A day that is not in the survey yet starts with the usual twelve hours.
  const closing = (day: MinisterDay) => round.days.find((x) => x.day === day)?.closes_at ?? Date.parse(round.round) + (day - 1.5) * DAY;
  return (
    <form className="block" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      run(async () => {
        if (!chosen.length) throw new Error('days_missing');
        await rpc('set_kvk_minister_days', { p_kingdom: KINGDOM, p_days: chosen.map((day) => ({ day, closes_at: fromInput(data.get(`close${day}`)) })) });
        reload();
      }, t('saved'));
    }}>
      <h3>{t('surveyDays')}</h3>
      <p className="quiet">{t('surveyDaysHint')}</p>
      {ALL_DAYS.map((x) => (
        <div key={x}>
          <label className="check"><input type="checkbox" checked={chosen.includes(x)} onChange={(e) => setChosen(e.target.checked ? [...chosen, x] : chosen.filter((y) => y !== x))} />{t(`kvkDay_${x}`)}</label>
          {chosen.includes(x) && <TimeInput name={`close${x}`} label={t('signupEnds')} value={closing(x)} required />}
        </div>
      ))}
      <button disabled={busy}>{t('save')}</button>
      {message}
    </form>
  );
}
