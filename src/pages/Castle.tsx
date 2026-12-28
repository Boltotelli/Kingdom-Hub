import { useState } from 'react';
import { db, KINGDOM, ok, rpc, type Kingdom } from '../api.ts';
import { useT } from '../i18n.tsx';
import { castleBattles, DAY } from '../lib/calendar.ts';
import { fairness, nextTurns, type ReignKind, type Turn } from '../lib/castle.ts';
import { downloadCsv, Field, fromInput, Loaded, Tag, TimeInput, useAction, useLoad } from '../ui.tsx';

interface Reign { id: number; kind: ReignKind; alliance_tag: string | null; holder_name: string | null; starts_at: string; status: 'proposed' | 'confirmed' }
interface MemberRow { id: number; alliance_id: string; joined_at: string; left_at: string | null; alliances: { tag: string } }
interface Plan { battle_at: string; note: string | null; alliances: { tag: string } }
const KINDS: ReignKind[] = ['king', 'supreme_king', 'transfer_manager'];

async function loadCastle() {
  const [reigns, members, plans, info] = await Promise.all([
    ok(db.from('reigns').select('id, kind, alliance_tag, holder_name, starts_at, status').eq('kingdom_id', KINGDOM).order('starts_at', { ascending: false })),
    ok(db.from('castle_members').select('id, alliance_id, joined_at, left_at, alliances(tag)').eq('kingdom_id', KINGDOM)),
    ok(db.from('castle_plans').select('battle_at, note, alliances(tag)').eq('kingdom_id', KINGDOM)),
    ok(db.from('kingdom_info').select('kvk_prep_start').eq('kingdom_id', KINGDOM).limit(1)),
  ]);
  const now = Date.now();
  const memberList = (members as unknown as MemberRow[]).map((m) => ({ ...m, tag: m.alliances.tag }));
  const planList = (plans as unknown as Plan[]).map((p) => ({ ...p, tag: p.alliances.tag }));
  const list = reigns as Reign[];
  // "Kingdom of Power" begins two days before the preparation.
  const prep = info[0]?.kvk_prep_start as string | undefined;
  const start = prep ? new Date(Date.parse(prep) - 2 * DAY).toISOString() : null;
  const battles = start ? castleBattles([{ name: 'Kingdom of Power', starts_at: start, ends_at: start }], now, now + 70 * DAY).filter((b) => Date.parse(b.starts_at) > now) : [];
  return {
    reigns: list, members: memberList, turns: nextTurns(battles, list, memberList, planList).slice(0, 3),
    accounts: KINDS.map((kind) => ({ kind, shares: fairness(kind, list, memberList, now) })),
  };
}

export function Castle({ kingdom, canWrite, isSuper }: { kingdom: Kingdom; canWrite: boolean; isSuper: boolean }) {
  const { t, n, d } = useT();
  const { run, busy, message } = useAction();
  const [editing, setEditing] = useState<Reign | 'new' | null>(null);
  const [planning, setPlanning] = useState<Turn | null>(null);
  const load = useLoad(loadCastle, []);
  const act = (action: () => Promise<unknown>) => run(async () => { await action(); setEditing(null); setPlanning(null); load.reload(); }, t('saved'));
  const old = editing === 'new' ? null : editing;
  const nap = kingdom.alliances.filter((a) => a.is_nap && a.active);
  const inDays = (ms: number) => n(Math.round(ms / DAY * 10) / 10);
  return (
    <>
      <div className="title"><h1>{t('castle')}</h1>{canWrite && <button className="primary" onClick={() => setEditing('new')}>{t('newReign')}</button>}</div>
      {editing && (
        <form key={old?.id ?? 'new'} className="block" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          act(() => rpc('save_reign', { p_kingdom: KINGDOM, p_id: old?.id ?? null, p_data: {
            kind: form.get('kind'), alliance_tag: form.get('alliance'), holder_name: form.get('holder'), starts_at: fromInput(form.get('start')),
          } }));
        }}>
          <h2>{t(old ? 'editReign' : 'newReign')}</h2>
          <Field label={t('kind')}><select name="kind" defaultValue={old?.kind}>{KINDS.map((k) => <option key={k} value={k}>{t(`reign_${k}`)}</option>)}</select></Field>
          <Field label={t('alliance')} hint={t('reignAllianceHint')}><input name="alliance" list="nap-tags" maxLength={8} defaultValue={old?.alliance_tag ?? ''} /></Field>
          <datalist id="nap-tags">{nap.map((a) => <option key={a.id} value={a.tag} />)}</datalist>
          <Field label={t('playerName')}><input name="holder" maxLength={60} defaultValue={old?.holder_name ?? ''} /></Field>
          <TimeInput name="start" label={t('start')} value={old?.starts_at ?? null} required />
          <div className="buttons">
            <button className="primary" disabled={busy}>{t('confirmReign')}</button><button type="button" onClick={() => setEditing(null)}>{t('cancel')}</button>
            {old && <button type="button" disabled={busy} onClick={() => act(() => rpc('dismiss_reign', { p_id: old.id }))}>{t('dismissReign')}</button>}
          </div>
        </form>
      )}
      {planning && (
        <form key={planning.battle_at} className="block" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          act(() => rpc('save_castle_plan', { p_kingdom: KINGDOM, p_battle: planning.battle_at, p_alliance: form.get('alliance') || null, p_note: form.get('note') }));
        }}>
          <h2>{t('planTurn')}: {d(planning.battle_at)}</h2>
          <Field label={t('alliance')}><select name="alliance" defaultValue={nap.find((a) => a.tag === planning.planned)?.id ?? ''}>
            <option value="">{t('useProposal')}</option>{nap.map((a) => <option key={a.id} value={a.id}>{a.tag} ({a.name})</option>)}
          </select></Field>
          <Field label={t('planNote')}><input name="note" maxLength={300} defaultValue={planning.note ?? ''} /></Field>
          <div className="buttons"><button className="primary" disabled={busy}>{t('save')}</button><button type="button" onClick={() => setPlanning(null)}>{t('cancel')}</button></div>
        </form>
      )}
      {message}
      <Loaded from={load}>{({ reigns, members, turns, accounts }) => {
        const [current] = reigns;
        const isIn = (id: string) => members.find((m) => m.alliance_id === id && !m.left_at);
        return (
          <>
            {current && (
              <section className="ruler">
                <Tag tag={current.alliance_tag} /> <strong>{current.holder_name ?? '–'}</strong>
                <span className="quiet">{t(`reign_${current.kind}`)}, {t('kingSince', { date: d(current.starts_at) })}</span>
                {current.status === 'proposed' && <span className="quiet">({t('unconfirmed')})</span>}
              </section>
            )}
            <h2>{t('nextTurns')}</h2>
            {turns.length === 0 ? <p className="quiet">{t('noTurns')}</p> : (
              <ol className="turns">{turns.map((turn) => (
                <li key={turn.battle_at}>
                  <Tag tag={turn.planned ?? turn.proposal} />
                  <span>{d(turn.battle_at)}, {t(`reign_${turn.kind}`)}</span>
                  <span className="quiet">{turn.planned ? t('decided') : t('proposal')}{turn.note && `: ${turn.note}`}</span>
                  {canWrite && <button onClick={() => setPlanning(turn)}>{t('edit')}</button>}
                </li>
              ))}</ol>
            )}
            <h2>{t('fairness')}</h2>
            <p>{t('fairnessHint')}</p>
            {accounts.map(({ kind, shares }) => (
              <details key={kind} open={kind === 'king'}>
                <summary>{t(`reign_${kind}`)}</summary>
                <div className="scroll"><table>
                  <thead><tr><th>{t('alliance')}</th><th className="number">{t('targetDays')}</th><th className="number">{t('actualDays')}</th><th className="number">{t('deficitDays')}</th></tr></thead>
                  <tbody>{shares.map((s) => (
                    <tr key={s.tag}><td><Tag tag={s.tag} /></td><td className="number">{inDays(s.target)}</td><td className="number">{inDays(s.actual)}</td><td className="number">{inDays(s.target - s.actual)}</td></tr>
                  ))}</tbody>
                </table></div>
              </details>
            ))}
            {isSuper && canWrite && (
              <>
                <h2>{t('castleMembers')}</h2>
                <ul className="switches">{nap.map((a) => {
                  const member = isIn(a.id);
                  return (
                    <li key={a.id}><Tag tag={a.tag} />
                      <form className="buttons" onSubmit={(event) => {
                        event.preventDefault();
                        act(() => rpc('set_castle_member', { p_alliance: a.id, p_member: true, p_from: fromInput(new FormData(event.currentTarget).get('from')) }));
                      }}>
                        <TimeInput key={member?.joined_at} name="from" label={t('takesPartFrom')} value={member?.joined_at ?? null} required />
                        <button disabled={busy}>{t('save')}</button>
                        {member && <button type="button" disabled={busy} onClick={() => act(() => rpc('set_castle_member', { p_alliance: a.id, p_member: false, p_from: new Date().toISOString() }))}>{t('leaveRotation')}</button>}
                      </form>
                    </li>
                  );
                })}</ul>
              </>
            )}
            <div className="title sub"><h2>{t('reignHistory')}</h2><button onClick={() => downloadCsv(`castle-${KINGDOM}`, [
              ['Start (UTC)', 'Kind', 'Alliance', 'Name', 'Status'], ...reigns.map((r) => [r.starts_at, r.kind, r.alliance_tag, r.holder_name, r.status]),
            ])}>{t('exportCsv')}</button></div>
            <div className="scroll"><table>
              <thead><tr><th>{t('start')}</th><th>{t('kind')}</th><th>{t('alliance')}</th><th>{t('playerName')}</th><th>{t('status')}</th>{canWrite && <th />}</tr></thead>
              <tbody>{reigns.map((r) => (
                <tr key={r.id}><td>{d(r.starts_at)}</td><td>{t(`reign_${r.kind}`)}</td><td><Tag tag={r.alliance_tag} /></td><td>{r.holder_name}</td>
                  <td>{r.status === 'proposed' ? <strong>{t('unconfirmed')}</strong> : t('confirmed')}</td>
                  {canWrite && <td className="actions"><button onClick={() => { setEditing(r); scrollTo(0, 0); }}>{t(r.status === 'proposed' ? 'check' : 'edit')}</button></td>}</tr>
              ))}</tbody>
            </table></div>
          </>
        );
      }}</Loaded>
    </>
  );
}
