import { useState } from 'react';
import { db, KINGDOM, ok, rpc, type Kingdom } from '../api.ts';
import { useT } from '../i18n.tsx';
import { proposeOwners } from '../lib/ranking.ts';
import { downloadCsv, Field, Loaded, Tag, useAction, useLoad } from '../ui.tsx';
import { loadResults, loadSeasons } from './Ranking.tsx';

interface Building { id: number; kind: 'sanctuary' | 'fortress'; number: number; open: boolean; active: boolean }
interface Allocation { id: number; building_id: number; alliance_id: string; valid_from: string; valid_to: string | null }

export function Buildings({ kingdom, canWrite, rankingOn }: { kingdom: Kingdom; canWrite: boolean; rankingOn: boolean }) {
  const { t, d } = useT();
  const { run, busy, message } = useAction();
  const [editing, setEditing] = useState<Building | 'new' | null>(null);
  // The owners on the screen while somebody works on a decision. Nothing counts before it is confirmed.
  const [draft, setDraft] = useState<Record<number, string[]> | null>(null);
  const nap = kingdom.alliances.filter((a) => a.is_nap && a.active);
  const tagOf = (id: string) => kingdom.alliances.find((a) => a.id === id)?.tag ?? '?';
  const load = useLoad(async () => {
    const [buildings, allocations, seasons] = await Promise.all([
      ok(db.from('buildings').select('id, kind, number, open, active').eq('kingdom_id', KINGDOM).order('kind').order('number')) as Promise<Building[]>,
      ok(db.from('allocations').select('id, building_id, alliance_id, valid_from, valid_to').order('valid_from', { ascending: false })) as Promise<Allocation[]>,
      rankingOn ? loadSeasons() : [],
    ]);
    // The newest season with a score for our alliances decides who picks first.
    for (const season of seasons) {
      const order = (await loadResults(season.starts_at)).filter((r) => r.rank !== null && nap.some((a) => a.tag === r.tag)).map((r) => r.tag);
      if (order.length) return { buildings, allocations, order };
    }
    return { buildings, allocations, order: [] as string[] };
  }, []);
  const act = (action: () => Promise<unknown>) => run(async () => { await action(); setEditing(null); setDraft(null); load.reload(); }, t('saved'));
  const old = editing === 'new' ? null : editing;
  const label = (b: Building) => `${t(b.kind)} ${b.number}`;
  return (
    <>
      <div className="title"><h1>{t('buildings')}</h1>{canWrite && <button onClick={() => setEditing('new')}>{t('addBuilding')}</button>}</div>
      <p>{t('buildingsHint')}</p>
      {editing && (
        <form key={old?.id ?? 'new'} className="block" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          act(() => rpc('save_building', { p_kingdom: KINGDOM, p_id: old?.id ?? null, p_data: { kind: form.get('kind'), number: Number(form.get('number')), open: form.has('open'), active: !old || form.has('active') } }));
        }}>
          <h2>{old ? label(old) : t('addBuilding')}</h2>
          <Field label={t('kind')}><select name="kind" defaultValue={old?.kind}><option value="sanctuary">{t('sanctuary')}</option><option value="fortress">{t('fortress')}</option></select></Field>
          <Field label={t('lawNumber')}><input name="number" type="number" min={1} max={99} required defaultValue={old?.number} /></Field>
          <label className="check"><input type="checkbox" name="open" defaultChecked={old?.open} />{t('openBuilding')}</label>
          {old && <label className="check"><input type="checkbox" name="active" defaultChecked={old.active} />{t('active')}</label>}
          <div className="buttons"><button className="primary" disabled={busy}>{t('save')}</button><button type="button" onClick={() => setEditing(null)}>{t('cancel')}</button></div>
        </form>
      )}
      {message}
      <Loaded from={load}>{({ buildings, allocations, order }) => {
        const active = buildings.filter((b) => b.active || canWrite);
        const owners = (b: Building) => allocations.filter((a) => a.building_id === b.id && !a.valid_to);
        const current = () => Object.fromEntries(buildings.filter((b) => b.active).map((b) => [b.id, owners(b).map((o) => o.alliance_id)]));
        const past = allocations.filter((a) => a.valid_to);
        const propose = () => {
          const plan = proposeOwners(buildings.filter((b) => b.active && !b.open).map((b) => b.id), order);
          setDraft({ ...current(), ...Object.fromEntries([...plan].map(([id, tag]) => [id, [nap.find((a) => a.tag === tag)!.id]])) });
        };
        return (
          <>
            {canWrite && buildings.length > 0 && (
              <div className="filters">
                {!draft && <button className="primary" onClick={() => setDraft(current())}>{t('decideOwners')}</button>}
                {!draft && order.length > 0 && <button onClick={propose}>{t('proposeOwners')}</button>}
                {draft && <button className="primary" disabled={busy} onClick={() => act(() => rpc('assign_buildings', {
                  p_kingdom: KINGDOM, p_rows: Object.entries(draft).map(([id, alliances]) => ({ building_id: Number(id), alliances })),
                }))}>{t('confirmOwners')}</button>}
                {draft && <button onClick={() => setDraft(null)}>{t('cancel')}</button>}
                {order.length > 0 && <span className="quiet">{t('pickOrder', { names: order.join(', ') })}</span>}
              </div>
            )}
            {active.length === 0 ? <p className="quiet">{t('noBuildings')}</p> : (
              <div className="scroll"><table>
                <thead><tr><th>{t('building')}</th><th>{t('alliance')}</th><th>{t('since')}</th>{canWrite && <th />}</tr></thead>
                <tbody>{active.map((b) => (
                  <tr key={b.id}>
                    <td>{label(b)}{b.open && <small className="quiet"> {t('openShort')}</small>}{!b.active && <small className="quiet"> {t('inactive')}</small>}</td>
                    <td>{draft && b.active ? (b.open
                      ? <span className="buttons">{nap.map((a) => <label key={a.id} className="check"><input type="checkbox" checked={draft[b.id]!.includes(a.id)}
                          onChange={(e) => setDraft({ ...draft, [b.id]: e.target.checked ? [...draft[b.id]!, a.id] : draft[b.id]!.filter((id) => id !== a.id) })} />{a.tag}</label>)}</span>
                      : <select aria-label={label(b)} value={draft[b.id]![0] ?? ''} onChange={(e) => setDraft({ ...draft, [b.id]: e.target.value ? [e.target.value] : [] })}>
                          <option value="">–</option>{nap.map((a) => <option key={a.id} value={a.id}>{a.tag}</option>)}
                        </select>)
                      : owners(b).length ? <span className="buttons">{owners(b).map((o) => <Tag key={o.id} tag={tagOf(o.alliance_id)} />)}</span> : <Tag tag={null} />}</td>
                    <td>{owners(b)[0] ? d(owners(b)[0]!.valid_from) : ''}</td>
                    {canWrite && <td className="actions"><button onClick={() => { setEditing(b); scrollTo(0, 0); }}>{t('edit')}</button></td>}
                  </tr>
                ))}</tbody>
              </table></div>
            )}
            <div className="title sub"><h2>{t('history')}</h2><button onClick={() => downloadCsv(`buildings-${KINGDOM}`, [
              ['Building', 'Alliance', 'From (UTC)', 'Until (UTC)'],
              ...allocations.map((a) => { const b = buildings.find((x) => x.id === a.building_id)!; return [`${b.kind} ${b.number}`, tagOf(a.alliance_id), a.valid_from, a.valid_to]; }),
            ])}>{t('exportCsv')}</button></div>
            {past.length === 0 ? <p className="quiet">{t('noPastOwners')}</p> : (
              <ul className="changes">{past.map((a) => (
                <li key={a.id}><time>{t('archiveUntil', { from: d(a.valid_from), to: d(a.valid_to) })}</time><span>{label(buildings.find((b) => b.id === a.building_id)!)}: {tagOf(a.alliance_id)}</span></li>
              ))}</ul>
            )}
          </>
        );
      }}</Loaded>
    </>
  );
}
