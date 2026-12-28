import { Fragment, useState } from 'react';
import { db, KINGDOM, ok } from '../api.ts';
import { useT } from '../i18n.tsx';
import { DAY } from '../lib/calendar.ts';
import { STRENGTHS, type Opponent as Data, type OpponentPlayer } from '../lib/mightpulse.ts';
import { townCenter } from '../lib/players.ts';
import { Choice, downloadCsv, Loaded, Tag, useLoad } from '../ui.tsx';
import { Ranking } from './Ranking.tsx';

type View = 'opponent' | 'ranking';

export function KvkCenter({ view, canWrite, napTags }: { view: View; canWrite: boolean; napTags: string[] }) {
  const { t } = useT();
  return (
    <>
      <div className="title">
        <h1>{t('kvkCenter')}</h1>
        <Choice label={t('view')} value={view} onChange={(next) => { location.hash = next === 'ranking' ? '#/kvk/ranking' : '#/kvk'; }}
          options={[{ value: 'opponent', label: t('viewOpponent') }, { value: 'ranking', label: t('viewRanking') }]} />
      </div>
      {view === 'ranking' ? <Ranking canWrite={canWrite} napTags={napTags} /> : <Opponent />}
    </>
  );
}

function Opponent() {
  const { t, n, d, short } = useT();
  const load = useLoad(() => ok(db.from('kvk_opponents').select('starts_at, data').eq('kingdom_id', KINGDOM).order('starts_at', { ascending: false }).limit(1)) as Promise<{ starts_at: string; data: Data }[]>, []);
  return (
    <Loaded from={load}>{([row]) => {
      if (!row) return <p className="quiet">{t('noOpponent')}</p>;
      const { data } = row;
      const own = t('opponentKingdom', { n: KINGDOM });
      const other = t('opponentKingdom', { n: data.kingdom_id });
      return (
        <>
          {/* Five days of preparation and the day of the battle. */}
          {Date.now() > Date.parse(row.starts_at) + 6 * DAY && <p className="notice">{t('pastOpponent')}</p>}
          <h2>{other}</h2>
          <p className="quiet">
            {data.king_name && <>{t('opponentKing', { name: data.king_name })} <Tag tag={data.king_alliance} />. </>}
            {data.points_at && `${t('pointsFrom', { date: d(data.points_at) })}. `}
            {data.boards_at && `${t('boardsFrom', { date: d(data.boards_at) })}.`}
          </p>
          {data.compare.length > 0 && (
            <section className="panel">
              <ul className="versus" aria-label={t('comparison')}>
                <li className="sides"><span>{own}</span><span /><span>{other}</span></li>
                {data.compare.map(({ field, ours, theirs }) => (
                  <li key={field}>
                    <span className={ours > theirs ? 'ahead' : undefined}>{short(ours)}</span><span>{t(`cmp_${field}`)}</span><span className={theirs > ours ? 'ahead' : undefined}>{short(theirs)}</span>
                    <div aria-hidden="true"><i style={{ width: `${ours + theirs ? (ours / (ours + theirs)) * 100 : 50}%` }} /><i /></div>
                  </li>
                ))}
              </ul>
              <p className="quiet">{t('comparisonHint')}</p>
            </section>
          )}
          <h2>{t('strongestAlliances')}</h2>
          <div className="scroll"><table>
            <thead><tr><th className="number">{t('rank')}</th><th>{t('alliance')}</th><th>{t('leader')}</th><th className="number">{t('power')}</th><th className="number">{t('members')}</th><th className="number">{t('kills')}</th><th className="number">{t('prepPoints')}</th></tr></thead>
            <tbody>{data.alliances.map((a, i) => (
              <tr key={i}><td className="number">{i + 1}</td><td><Tag tag={a.tag} /> <span className="quiet">{a.name}</span></td><td>{a.leader ?? '–'}</td>
                <td className="number">{short(a.power)}</td><td className="number">{n(a.members)}</td><td className="number">{short(a.kills)}</td><td className="number">{short(a.points)}</td></tr>
            ))}</tbody>
          </table></div>
          <Players data={data} />
        </>
      );
    }}</Loaded>
  );
}

const SORTS = ['power', 'kills', 'troops', 'heroes', 'points', 'town_center'] as const;
type Sort = (typeof SORTS)[number];
const valueOf = (p: OpponentPlayer, sort: Sort) => (sort === 'troops' || sort === 'heroes' ? p.strengths[sort]?.value ?? null : p[sort]);
const STEP = 25;

function Players({ data }: { data: Data }) {
  const { t, n, d, short } = useT();
  const [sort, setSort] = useState<Sort>('power');
  const [tag, setTag] = useState('');
  const [text, setText] = useState('');
  const [limit, setLimit] = useState(STEP);
  const [open, setOpen] = useState<number | null>(null);
  const labels: Record<Sort, string> = { power: t('power'), kills: t('kills'), troops: t('str_troops'), heroes: t('str_heroes'), points: t('prepPoints'), town_center: t('townCenter') };
  // The rank is the one in the whole kingdom, so it stays the same while somebody searches.
  const ranked = [...data.players].sort((a, b) => (valueOf(b, sort) ?? -1) - (valueOf(a, sort) ?? -1) || (b.power ?? 0) - (a.power ?? 0))
    .map((player, i) => ({ player, rank: valueOf(player, sort) === null ? null : i + 1 }));
  const wanted = text.trim().toLowerCase();
  const shown = ranked.filter(({ player: p }) => (!tag || p.tag === tag) && (!wanted || p.name.toLowerCase().includes(wanted) || String(p.id) === wanted));
  const tags = [...new Set(data.players.flatMap((p) => p.tag ?? []))].sort();
  return (
    <>
      <h2>{t('strongestPlayers')}</h2>
      <p className="quiet">{t('playersHint')}</p>
      <div className="filters">
        <input type="search" aria-label={t('search')} placeholder={t('search')} value={text} onChange={(e) => { setText(e.target.value); setLimit(STEP); }} />
        <select aria-label={t('alliance')} value={tag} onChange={(e) => { setTag(e.target.value); setLimit(STEP); }}>
          <option value="">{t('allAlliances')}</option>
          {tags.map((x) => <option key={x}>{x}</option>)}
        </select>
        <button onClick={() => downloadCsv(`kvk-opponent-${data.kingdom_id}`, [
          ['Rank', 'Player ID', 'Name', 'Alliance', 'Power', 'Kills', 'Prep points', 'Town Center', 'Last active (UTC)', ...STRENGTHS],
          ...shown.map(({ player: p, rank }) => [rank, p.id, p.name, p.tag, p.power, p.kills, p.points, townCenter(p.town_center), p.last_active_at, ...STRENGTHS.map((s) => p.strengths[s]?.value ?? null)]),
        ])}>{t('exportCsv')}</button>
      </div>
      {shown.length === 0 ? <p className="quiet">{t('noPlayers')}</p> : (
        <div className="scroll rivals"><table>
          <thead><tr><th className="number">{t('rank')}</th><th>{t('name')}</th><th>{t('alliance')}</th>
            {SORTS.map((s) => <th key={s} className="number" aria-sort={sort === s ? 'descending' : undefined}><button onClick={() => { setSort(s); setLimit(STEP); }}>{labels[s]}</button></th>)}
            <th>{t('lastActive')}</th></tr></thead>
          <tbody>{shown.slice(0, limit).map(({ player: p, rank }) => (
            <Fragment key={p.uid}>
              <tr><td className="number"><strong>{rank ?? '–'}</strong></td>
                <td><button className="name" aria-expanded={open === p.uid} onClick={() => setOpen(open === p.uid ? null : p.uid)}>{p.name}</button></td><td><Tag tag={p.tag} /></td>
                {SORTS.map((s) => <td key={s} className="number">{s === 'town_center' ? townCenter(p.town_center) : short(valueOf(p, s))}</td>)}
                <td>{d(p.last_active_at)}</td></tr>
              {open === p.uid && (
                <tr className="details"><td colSpan={SORTS.length + 4}><dl className="facts">
                  <div><dt>{t('playerId')}</dt><dd>{p.id ?? '–'}</dd></div>
                  {STRENGTHS.map((s) => <div key={s}><dt>{t(`str_${s}`)}</dt><dd>{n(p.strengths[s]?.value ?? null)}{p.strengths[s] && <span className="quiet"> ({t('rankOf', { n: p.strengths[s].rank })})</span>}</dd></div>)}
                </dl></td></tr>
              )}
            </Fragment>
          ))}</tbody>
        </table></div>
      )}
      {shown.length > limit && <div className="pager"><button onClick={() => setLimit(limit + STEP)}>{t('showMore')}</button><span className="quiet">{limit} / {shown.length}</span></div>}
    </>
  );
}
