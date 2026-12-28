import { useLayoutEffect, useRef, useState } from 'react';
import { db, KINGDOM, ok, rpc } from '../api.ts';
import { useT } from '../i18n.tsx';
import { kvkRanking, type KvkResult } from '../lib/ranking.ts';
import { Choice, downloadCsv, Field, Loaded, Tag, useAction, useLoad } from '../ui.tsx';

export interface Season { starts_at: string; opponent: number | null; updated_at: string | null }
export const loadSeasons = () => ok(db.from('kvk_seasons').select('starts_at, opponent, updated_at').eq('kingdom_id', KINGDOM).order('starts_at', { ascending: false })) as Promise<Season[]>;
export const loadResults = async (season: string) =>
  kvkRanking(await ok(db.from('kvk_results').select('tag, name, base_power, base_members, points, days').eq('kingdom_id', KINGDOM).eq('starts_at', season)) as KvkResult[]);

export function Ranking({ canWrite, napTags }: { canWrite: boolean; napTags: string[] }) {
  const { t, n, d, score } = useT();
  const { run, busy, message } = useAction();
  const [chosen, setChosen] = useState<string | null>(null);
  const [napOnly, setNapOnly] = useState(true);
  const [editing, setEditing] = useState<KvkResult | null>(null);
  const load = useLoad(async () => {
    const seasons = await loadSeasons();
    const season = seasons.find((s) => s.starts_at === chosen) ?? seasons[0];
    return { seasons, season, rows: season ? await loadResults(season.starts_at) : [] };
  }, [chosen]);
  return (
    <>
      <h1>{t('kvkRanking')}</h1>
      <p>{t('rankingHint')}</p>
      <Loaded from={load}>{({ seasons, season, rows }) => {
        if (!season) return <p className="quiet">{t('noSeasons')}</p>;
        // Ranks are given among the alliances on the screen.
        const shown = kvkRanking(rows.filter((r) => !napOnly || napTags.includes(r.tag)));
        return (
          <>
            <div className="filters">
              <select aria-label={t('season')} value={season.starts_at} onChange={(e) => { setChosen(e.target.value); setEditing(null); }}>
                {seasons.map((s) => <option key={s.starts_at} value={s.starts_at}>{d(s.starts_at).slice(0, -11)}{s.opponent && ` ${t('opponent', { n: s.opponent })}`}</option>)}
              </select>
              <label className="check"><input type="checkbox" checked={napOnly} onChange={(e) => setNapOnly(e.target.checked)} />{t('napOnly')}</label>
              <button onClick={() => downloadCsv(`kvk-${KINGDOM}-${season.starts_at.slice(0, 10)}`, [
                ['Rank', 'Alliance', 'Score', 'Points', 'Base power', 'Base members', 'Day 1', 'Day 2', 'Day 3', 'Day 4', 'Day 5'],
                ...shown.map((r) => [r.rank, r.tag, r.score, r.points, r.base_power, r.base_members, ...[0, 1, 2, 3, 4].map((i) => r.days[i] ?? null)]),
              ])}>{t('exportCsv')}</button>
              <span className="quiet">{season.updated_at ? t('pointsFrom', { date: d(season.updated_at) }) : t('noPoints')}</span>
            </div>
            {editing && (
              <form key={editing.tag} className="block" onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                run(async () => {
                  await rpc('save_kvk_base', { p_kingdom: KINGDOM, p_starts_at: season.starts_at, p_tag: editing.tag, p_power: Number(form.get('power')), p_members: Number(form.get('members')) });
                  setEditing(null);
                  load.reload();
                }, t('saved'));
              }}>
                <h2>{t('baseValues')}: {editing.tag}</h2>
                <p>{t('baseHint')}</p>
                <Field label={t('power')}><input name="power" type="number" min={0} required defaultValue={editing.base_power ?? ''} /></Field>
                <Field label={t('members')}><input name="members" type="number" min={0} max={200} required defaultValue={editing.base_members ?? ''} /></Field>
                <div className="buttons"><button className="primary" disabled={busy}>{t('save')}</button><button type="button" onClick={() => setEditing(null)}>{t('cancel')}</button></div>
              </form>
            )}
            {message}
            <div className="scroll"><table>
              <thead><tr><th className="number">{t('rank')}</th><th>{t('alliance')}</th><th className="number">{t('score')}</th><th className="number">{t('points')}</th>
                <th className="number">{t('basePower')}</th><th className="number">{t('members')}</th>{[1, 2, 3, 4, 5].map((i) => <th key={i} className="number">{t('dayN', { n: i })}</th>)}{canWrite && <th />}</tr></thead>
              <tbody>{shown.map((r) => (
                <tr key={r.tag}><td className="number"><strong>{r.rank ?? '–'}</strong></td><td><Tag tag={r.tag} /></td>
                  <td className="number">{r.score === null ? <span className="quiet">{t('notCalculable')}</span> : score(r.score)}</td>
                  <td className="number">{n(r.points)}</td><td className="number">{n(r.base_power)}</td><td className="number">{n(r.base_members)}</td>
                  {[0, 1, 2, 3, 4].map((i) => <td key={i} className="number">{n(r.days[i] ?? null)}</td>)}
                  {canWrite && <td className="actions"><button onClick={() => { setEditing(r); scrollTo(0, 0); }}>{t('baseValues')}</button></td>}</tr>
              ))}</tbody>
            </table></div>
          </>
        );
      }}</Loaded>
    </>
  );
}

type Measure = 'score' | 'points' | 'base_power';

// Bars instead of numbers, for the overview. After a switch the rows glide to their new places.
export function RankingBars({ rows }: { rows: (KvkResult & { score: number | null })[] }) {
  const { t, score, short } = useT();
  const [measure, setMeasure] = useState<Measure>('score');
  const list = useRef<HTMLOListElement>(null);
  const before = useRef(new Map<Element, number>());
  const sorted = [...rows].sort((a, b) => (b[measure] ?? -1) - (a[measure] ?? -1) || a.tag.localeCompare(b.tag));
  const most = Math.max(...rows.map((r) => r[measure] ?? 0));

  const change = (next: Measure) => {
    // Where the rows are seen now, even in the middle of a movement.
    before.current = new Map([...list.current!.children].map((row) => [row, row.getBoundingClientRect().top]));
    setMeasure(next);
  };
  useLayoutEffect(() => {
    const rowsNow = [...list.current!.children];
    rowsNow.forEach((row) => row.getAnimations().forEach((a) => a.cancel()));
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const row of rowsNow) {
      const old = before.current.get(row);
      const by = old === undefined ? 0 : old - row.getBoundingClientRect().top;
      if (by) row.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.77, 0, .175, 1)' });
    }
  }, [measure]);

  const text = (value: number | null) => (value === null ? t('notCalculable') : measure === 'score' ? score(value) : short(value));
  return (
    <>
      <div className="title sub"><h2><a href="#/ranking">{t('kvkRanking')}</a></h2>
        <Choice label={t('sortBy')} value={measure} onChange={change} options={[{ value: 'score', label: t('score') }, { value: 'points', label: t('points') }, { value: 'base_power', label: t('power') }]} />
      </div>
      <ol className="bars" ref={list}>{sorted.map((r, i) => (
        <li key={r.tag}>
          <span className="place">{i + 1}</span><span><Tag tag={r.tag} /> <span className="quiet">{r.name}</span></span><span>{text(r[measure])}</span>
          <div><i style={{ transform: `scaleX(${most ? (r[measure] ?? 0) / most : 0})` }} /></div>
        </li>
      ))}</ol>
    </>
  );
}
