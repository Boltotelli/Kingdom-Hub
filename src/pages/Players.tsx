import { useEffect, useState } from 'react';
import { db, KINGDOM, ok, rpc, type Change, type Player as Row } from '../api.ts';
import { useT } from '../i18n.tsx';
import { ACTIVE_DAYS, activity, lastSign, townCenter } from '../lib/players.ts';
import { downloadCsv, Field, Loaded, Tag, useAction, useLoad } from '../ui.tsx';

const PAGE = 50;
const COLUMNS = 'id, name, power, alliance_tag, town_center, last_active_at, power_changed_at, observed_at, note, left_kingdom_at, moved_to';
type Sort = 'name' | 'power' | 'alliance_tag' | 'town_center';
interface Filter { text: string; alliance: string; activeOnly: boolean; sort: Sort; ascending: boolean }

function query({ text, alliance, activeOnly, sort, ascending }: Filter) {
  let q = db.from('players').select(COLUMNS, { count: 'exact' }).eq('kingdom_id', KINGDOM);
  const search = text.trim();
  if (/^\d{5,}$/.test(search)) q = q.eq('id', Number(search));
  else if (search) q = q.ilike('name', `%${search.replace(/[\\%_]/g, '\\$&')}%`);
  if (alliance === '-') q = q.is('alliance_tag', null);
  else if (alliance) q = q.eq('alliance_tag', alliance.slice(1));
  if (activeOnly) {
    const since = new Date(Date.now() - ACTIVE_DAYS * 86_400_000).toISOString();
    q = q.or(`last_active_at.gte.${since},power_changed_at.gte.${since}`);
  }
  return q.order(sort, { ascending, nullsFirst: false }).order('id');
}

function useDelayed<T>(value: T) {
  const [delayed, setDelayed] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return delayed;
}

export function Players() {
  const { t, n, d } = useT();
  const [filter, setFilter] = useState<Filter>({ text: '', alliance: '', activeOnly: false, sort: 'power', ascending: false });
  const [page, setPage] = useState(0);
  const { run, busy, message } = useAction();
  const applied = useDelayed(filter);
  const change = (part: Partial<Filter>) => { setFilter({ ...filter, ...part }); setPage(0); };

  const tags = useLoad(() => ok(db.from('roster_sources').select('tag').eq('kingdom_id', KINGDOM).order('tag')), []);
  const list = useLoad(async () => {
    const { data, count, error } = await query(applied).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw error;
    return { rows: data as Row[], count: count ?? 0 };
  }, [applied, page]);

  const download = () => run(async () => {
    const rows: Row[] = [];
    // The server hands out at most 1000 rows at once.
    for (;;) {
      const part = (await ok(query(filter).range(rows.length, rows.length + 999))) as Row[];
      rows.push(...part);
      if (part.length < 1000) break;
    }
    downloadCsv(`players-${KINGDOM}-${new Date().toISOString().slice(0, 10)}`, [
      ['Player ID', 'Name', 'Alliance', 'Power', 'Town Center', 'Last sign of activity (UTC)', 'Note'],
      ...rows.map((p) => [p.id, p.name, p.alliance_tag, p.power, townCenter(p.town_center), lastSign(p), p.note]),
    ]);
  });

  const heading = (sort: Sort, label: string, number = false) => (
    <th className={number ? 'number' : undefined} aria-sort={filter.sort === sort ? (filter.ascending ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => change({ sort, ascending: filter.sort === sort ? !filter.ascending : !number })}>{label}</button>
    </th>
  );

  return (
    <>
      <h1>{t('players')}</h1>
      <div className="filters">
        <input type="search" aria-label={t('search')} placeholder={t('search')} value={filter.text} onChange={(e) => change({ text: e.target.value })} />
        <select aria-label={t('alliance')} value={filter.alliance} onChange={(e) => change({ alliance: e.target.value })}>
          <option value="">{t('allAlliances')}</option>
          <option value="-">{t('noAlliance')}</option>
          {tags.data?.map(({ tag }) => <option key={tag} value={`=${tag}`}>{tag}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={filter.activeOnly} onChange={(e) => change({ activeOnly: e.target.checked })} />{t('activeOnly')}</label>
        <button onClick={download} disabled={busy}>{t('exportCsv')}</button>
      </div>
      {message}
      <Loaded from={list}>{({ rows, count }) => rows.length === 0 ? <p className="quiet">{t('noPlayers')}</p> : (
        <>
          <div className="scroll">
            <table aria-busy={list.loading}>
              <thead><tr>
                {heading('name', t('name'))}<th>{t('playerId')}</th>{heading('alliance_tag', t('alliance'))}
                {heading('power', t('power'), true)}{heading('town_center', t('townCenter'), true)}<th>{t('lastSign')}</th>
              </tr></thead>
              <tbody>{rows.map((p) => (
                <tr key={p.id}>
                  <td><a href={`#/players/${p.id}`}>{p.name}</a></td>
                  <td>{p.id}</td>
                  <td><Tag tag={p.alliance_tag} /></td>
                  <td className="number">{n(p.power)}</td>
                  <td className="number">{townCenter(p.town_center)}</td>
                  <td>{activity(p) === 'unknown' ? <span className="quiet">{t('unknown')}</span> : d(lastSign(p))}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="pager">
            <span>{t('count', { n: n(count) })}</span>
            <button disabled={page === 0} onClick={() => setPage(page - 1)}>{t('previous')}</button>
            <span>{page + 1} / {Math.ceil(count / PAGE)}</span>
            <button disabled={(page + 1) * PAGE >= count} onClick={() => setPage(page + 1)}>{t('next')}</button>
          </div>
        </>
      )}</Loaded>
    </>
  );
}

export function Player({ id, canWrite }: { id: number; canWrite: boolean }) {
  const { t, n, d } = useT();
  const { run, busy, message } = useAction();
  const load = useLoad(async () => {
    const [player, changes] = await Promise.all([
      ok(db.from('players').select(COLUMNS).eq('id', id).maybeSingle()),
      ok(db.from('player_history').select('id, field, old_value, new_value, observed_at').eq('player_id', id).order('observed_at', { ascending: false }).limit(100)),
    ]);
    return { player: player as Row | null, changes: changes as Change[] };
  }, [id]);
  return (
    <>
      <p><a href="#/players">{t('back')}</a></p>
      <Loaded from={load}>{({ player, changes }) => !player ? <p className="notice bad">{t('notFound')}</p> : (
        <>
          <h1>{player.name}</h1>
          <dl className="facts">
            <div><dt>{t('playerId')}</dt><dd>{player.id}</dd></div>
            <div><dt>{t('alliance')}</dt><dd><Tag tag={player.alliance_tag} /></dd></div>
            <div><dt>{t('power')}</dt><dd>{n(player.power)}</dd></div>
            <div><dt>{t('townCenter')}</dt><dd>{townCenter(player.town_center)}</dd></div>
            <div><dt>{t('lastSign')}</dt><dd>{lastSign(player) ? `${d(lastSign(player))}, ${t(activity(player)).toLowerCase()}` : t('unknown')}</dd></div>
          </dl>
          {player.left_kingdom_at && <p className="notice bad">{player.moved_to ? t('movedTo', { date: d(player.left_kingdom_at), kingdom: player.moved_to }) : t('leftSince', { date: d(player.left_kingdom_at) })}</p>}
          {canWrite && (
            <p><button disabled={busy} onClick={() => run(async () => { await rpc('set_player_left', { p_player: id, p_left: !player.left_kingdom_at }); load.reload(); }, t('saved'))}>
              {t(player.left_kingdom_at ? 'markReturned' : 'markLeft')}</button> <small className="quiet">{t('leftHint')}</small></p>
          )}
          {(canWrite || player.note) && (
            <form className="block" onSubmit={(event) => {
              event.preventDefault();
              const note = String(new FormData(event.currentTarget).get('note'));
              run(() => rpc('set_player_note', { p_player: id, p_note: note }), t('saved'));
            }}>
              <Field label={t('note')} hint={t('noteHint')}>
                <textarea name="note" rows={3} maxLength={500} defaultValue={player.note ?? ''} readOnly={!canWrite} />
              </Field>
              {message}
              {canWrite && <button className="primary" disabled={busy}>{t('save')}</button>}
            </form>
          )}
          <h2>{t('history')}</h2>
          {changes.length === 0 ? <p className="quiet">{t('noHistory')}</p> : (
            <ul className="changes">{changes.map((c) => (
              <li key={c.id}>
                <time>{d(c.observed_at)}</time>
                <span>{t(`field_${c.field}`)}: <s>{c.old_value ?? t('none')}</s> <strong>{c.new_value ?? t('none')}</strong></span>
              </li>
            ))}</ul>
          )}
        </>
      )}</Loaded>
    </>
  );
}
