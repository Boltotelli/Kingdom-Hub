import { useState, type FormEvent } from 'react';
import { db, KINGDOM, loadLaws, ok, rpc, type LawVersion } from '../api.ts';
import { useT, type Key } from '../i18n.tsx';
import { cleanPicture } from '../lib/picture.ts';
import { downloadCsv, Field, fromInput, Loaded, Shield, TimeInput, useAction, useLoad } from '../ui.tsx';

type Status = 'active' | 'planned' | 'resting' | 'expired' | 'lifted';
interface Evidence { id: string; path: string; caption: string | null; released: boolean; url?: string }
interface Penalty {
  id: number; kind: string; player_id: number | null; player_name: string | null; alliance_tag: string | null; current_alliance: string | null;
  reason: string; decided_by: string; starts_at: string; ends_at: string | null; lifted_at: string | null; lifted_reason: string | null;
  status: Status; laws: number[]; evidence: Evidence[]; internal_note: string | null; incidents: number[] | null;
}
interface Incident {
  id: number; kind: 'violation' | 'warning'; player_id: number | null; player_name: string | null; alliance_tag: string | null;
  happened_at: string; description: string; withdrawn: boolean; incident_laws: { law_id: number }[];
}
const KINDS = ['nap_exclusion', 'minister_ban', 'event_exclusion'];
const who = (x: Penalty | Incident) => (x.player_id ? `${x.player_name}${x.alliance_tag ? ` (${x.alliance_tag})` : ''}` : x.alliance_tag!);

async function loadBans() {
  const [penalties, versions] = await Promise.all([rpc<Penalty[]>('list_penalties', { p_kingdom: KINGDOM }), loadLaws()]);
  const files = penalties.flatMap((p) => p.evidence);
  if (files.length) {
    const { data } = await db.storage.from('evidence').createSignedUrls(files.map((f) => f.path), 3600);
    for (const f of files) f.url = data?.find((x) => x.path === f.path)?.signedUrl || undefined;
  }
  // The newest version of each law, also of removed ones. Versions arrive newest first.
  const laws = new Map<number, LawVersion>();
  for (const v of versions) if (!laws.has(v.law_id)) laws.set(v.law_id, v);
  return { penalties, laws };
}

export function Bans({ canRead, canWrite, lawsOn }: { canRead: boolean; canWrite: boolean; lawsOn: boolean }) {
  const { t, d } = useT();
  const { run, busy, message } = useAction();
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<Penalty | 'new' | null>(null);
  const [entry, setEntry] = useState<Incident | 'new' | null>(null);
  const load = useLoad(loadBans, [canRead]);
  const incidents = useLoad(async () => (canRead ? ok(db.from('incidents')
    .select('id, kind, player_id, player_name, alliance_tag, happened_at, description, withdrawn, incident_laws(law_id)')
    .eq('kingdom_id', KINGDOM).order('happened_at', { ascending: false }).limit(500)) as Promise<Incident[]> : []), [canRead]);
  const act = (action: () => Promise<unknown>) =>
    run(async () => { await action(); setEditing(null); setEntry(null); load.reload(); incidents.reload(); }, t('saved'));
  const show = (set: () => void) => { setEditing(null); setEntry(null); set(); scrollTo(0, 0); };

  return (
    <>
      <div className="title"><h1>{t('bans')}</h1>{canWrite && <button className="primary" onClick={() => show(() => setEditing('new'))}>{t('newBan')}</button>}</div>
      <p>{t('bansIntro')}</p>
      <Loaded from={load}>{({ penalties, laws }) => {
        const shown = penalties.filter((p) => all || p.status === 'active' || p.status === 'planned');
        const lawNames = (ids: number[]) => ids.map((id) => laws.get(id)).filter((v) => v !== undefined).sort((a, b) => a.number - b.number);
        return (
          <>
            {editing && <PenaltyForm key={editing === 'new' ? 'new' : editing.id} old={editing === 'new' ? null : editing} laws={laws} incidents={incidents.data ?? []} busy={busy}
              cancel={() => setEditing(null)} act={act} />}
            {entry && <IncidentForm key={entry === 'new' ? 'new' : entry.id} old={entry === 'new' ? null : entry} laws={laws} busy={busy} cancel={() => setEntry(null)} act={act} />}
            {message}
            <div className="filters">
              <select aria-label={t('bans')} value={all ? 'all' : ''} onChange={(e) => setAll(e.target.value === 'all')}>
                <option value="">{t('showActive')}</option><option value="all">{t('showAll')}</option>
              </select>
              <button onClick={() => downloadCsv(`bans-${KINGDOM}-${new Date().toISOString().slice(0, 10)}`, [
                ['Player ID', 'Player', 'Alliance', 'Current alliance', 'Kind', 'Status', 'Start (UTC)', 'End (UTC)', 'Reason', 'Laws', 'Decided by', 'Lifted (UTC)', 'Lifted because'],
                ...shown.map((p) => [p.player_id, p.player_name, p.alliance_tag, p.current_alliance, t(`ban_${p.kind}` as Key), t(`status_${p.status}`), p.starts_at, p.ends_at, p.reason,
                  lawNames(p.laws).map((v) => v.number).join(' '), p.decided_by, p.lifted_at, p.lifted_reason]),
              ])}>{t('exportCsv')}</button>
            </div>
            {shown.length === 0 && <p className="quiet">{t('noBans')}</p>}
            <ul className="cases">{shown.map((p) => (
              <li key={p.id} className={p.status}>
                <header>
                  {p.alliance_tag && <Shield tag={p.alliance_tag} size={34} />}
                  <div>
                    <h2>{who(p)}</h2>
                    <p>{t(`ban_${p.kind}` as Key)}, {t('fromTo', { date: d(p.starts_at) })}, {p.ends_at ? t('until', { date: d(p.ends_at) }) : t('permanent')}</p>
                  </div>
                  <strong>{t(`status_${p.status}`)}</strong>
                </header>
                <p>{p.reason}</p>
                {lawNames(p.laws).length > 0 && <ul className="broken">{lawNames(p.laws).map((v) => <li key={v.law_id}><b>{lawsOn ? <a href="#/laws">{v.number}</a> : v.number}</b> <span lang="en">{v.text}</span></li>)}</ul>}
                <p className="quiet">{t('decidedBy')}: {p.decided_by}{p.player_id && `. ${t('playerId')}: ${p.player_id}`}
                  {p.current_alliance && p.current_alliance !== p.alliance_tag && `, ${t('nowIn', { tag: p.current_alliance })}`}</p>
                {p.lifted_at && <p>{t('status_lifted')}: {d(p.lifted_at)}{p.lifted_reason && `. ${p.lifted_reason}`}</p>}
                {p.internal_note && <p className="internal"><b>{t('internalNote')}:</b> {p.internal_note}</p>}
                {p.evidence.length > 0 && <ul className="evidence">{p.evidence.map((e) => (
                  <li key={e.id}>
                    {e.url && <a href={e.url} target="_blank" rel="noreferrer"><img src={e.url} alt={e.caption ?? t('evidence')} loading="lazy" /></a>}
                    {e.caption && <span>{e.caption}</span>}
                    {!e.released && <strong>{t('internal')}</strong>}
                  </li>
                ))}</ul>}
                {canWrite && <button onClick={() => show(() => setEditing(p))}>{t('edit')}</button>}
              </li>
            ))}</ul>
            {canRead && (
              <>
                <div className="title sub"><h2>{t('incidents')}</h2>{canWrite && <button onClick={() => show(() => setEntry('new'))}>{t('newIncident')}</button>}</div>
                <p className="quiet">{t('incidentsHint')}</p>
                <Loaded from={incidents}>{(rows) => rows.length === 0 ? <p className="quiet">{t('noIncidents')}</p> : (
                  <div className="scroll"><table>
                    <thead><tr><th>{t('happenedAt')}</th><th>{t('kind')}</th><th>{t('against')}</th><th>{t('lawsBroken')}</th><th>{t('description')}</th><th></th></tr></thead>
                    <tbody>{rows.map((i) => (
                      <tr key={i.id}>
                        <td>{d(i.happened_at)}</td><td>{t(i.kind)}{i.withdrawn && ` (${t('withdrawn').toLowerCase()})`}</td><td>{who(i)}</td>
                        <td>{lawNames(i.incident_laws.map((x) => x.law_id)).map((v) => v.number).join(', ')}</td><td className="wrap">{i.description}</td>
                        <td className="actions">{canWrite && <button onClick={() => show(() => setEntry(i))}>{t('edit')}</button>}</td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                )}</Loaded>
              </>
            )}
          </>
        );
      }}</Loaded>
    </>
  );
}

function Subject() {
  const { t } = useT();
  const [kind, setKind] = useState('player');
  return (
    <>
      <Field label={t('against')}><select value={kind} onChange={(e) => setKind(e.target.value)}><option value="player">{t('player')}</option><option value="alliance">{t('alliance')}</option></select></Field>
      {kind === 'player' ? (
        <>
          <Field label={t('playerId')}><input name="player_id" inputMode="numeric" pattern="\d{4,15}" required /></Field>
          <Field label={t('nameIfUnknown')}><input name="player_name" maxLength={60} /></Field>
        </>
      ) : <Field label={t('tag')} hint={t('tagHint')}><input name="alliance_tag" required pattern="\S{1,8}" autoCapitalize="none" /></Field>}
    </>
  );
}

function LawChoice({ laws, chosen }: { laws: Map<number, LawVersion>; chosen: number[] }) {
  const { t } = useT();
  const list = [...laws.values()].filter((v) => !v.valid_to || chosen.includes(v.law_id)).sort((a, b) => a.number - b.number);
  if (!list.length) return null;
  return (
    <fieldset><legend>{t('lawsBroken')}</legend>{list.map((v) => (
      <label key={v.law_id} className="check"><input type="checkbox" name="laws" value={v.law_id} defaultChecked={chosen.includes(v.law_id)} /><span><b>{v.number}</b> <span lang="en">{v.text}</span></span></label>
    ))}</fieldset>
  );
}

const subject = (form: FormData) => ({
  player_id: Number(form.get('player_id')) || null, player_name: form.get('player_name') || null, alliance_tag: form.get('alliance_tag') || null,
});
const numbers = (form: FormData, name: string) => form.getAll(name).map(Number);
type Act = (action: () => Promise<unknown>) => void;

function IncidentForm({ old, laws, busy, cancel, act }: { old: Incident | null; laws: Map<number, LawVersion>; busy: boolean; cancel: () => void; act: Act }) {
  const { t } = useT();
  const [now] = useState(Date.now);
  return (
    <form className="block" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      act(() => rpc('save_incident', { p_kingdom: KINGDOM, p_id: old?.id ?? null, p_data: {
        ...subject(form), kind: form.get('kind'), happened_at: fromInput(form.get('at')), description: form.get('description'), withdrawn: form.has('withdrawn'), laws: numbers(form, 'laws'),
      } }));
    }}>
      <h2>{old ? who(old) : t('newIncident')}</h2>
      {!old && <Subject />}
      <Field label={t('kind')}><select name="kind" defaultValue={old?.kind}><option value="violation">{t('violation')}</option><option value="warning">{t('warning')}</option></select></Field>
      <TimeInput name="at" label={t('happenedAt')} value={old?.happened_at ?? now} required />
      <Field label={t('description')}><textarea name="description" rows={3} maxLength={2000} required defaultValue={old?.description} /></Field>
      <LawChoice laws={laws} chosen={old?.incident_laws.map((x) => x.law_id) ?? []} />
      {old && <label className="check"><input type="checkbox" name="withdrawn" defaultChecked={old.withdrawn} />{t('withdrawn')}</label>}
      <div className="buttons"><button className="primary" disabled={busy}>{t('saveIncident')}</button><button type="button" onClick={cancel}>{t('cancel')}</button></div>
    </form>
  );
}

interface PenaltyProps { old: Penalty | null; laws: Map<number, LawVersion>; incidents: Incident[]; busy: boolean; cancel: () => void; act: Act }

function PenaltyForm({ old, laws, incidents, busy, cancel, act }: PenaltyProps) {
  const { t, d } = useT();
  const [kind, setKind] = useState(old?.kind ?? 'nap_exclusion');
  const [now] = useState(Date.now);
  const related = old ? incidents.filter((i) => old.incidents?.includes(i.id) || (old.player_id ? i.player_id === old.player_id : i.alliance_tag === old.alliance_tag)) : [];
  const lift = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = new FormData(event.currentTarget).get('reason');
    act(() => rpc('lift_penalty', { p_id: old!.id, p_reason: reason }));
  };
  const upload = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    act(async () => {
      const path = `${KINGDOM}/${crypto.randomUUID()}.jpg`;
      const { error } = await db.storage.from('evidence').upload(path, await cleanPicture(form.get('file') as File), { contentType: 'image/jpeg' });
      if (error) throw error;
      await rpc('save_evidence', { p_penalty: old!.id, p_path: path, p_caption: form.get('caption'), p_released: false });
    });
  };
  const remove = (e: Evidence) => act(async () => {
    const { error } = await db.storage.from('evidence').remove([e.path]);
    if (error) throw error;
    await rpc('delete_evidence', { p_id: e.id });
  });
  return (
    <div className="pair">
      <form className="block" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        act(() => rpc('save_penalty', { p_kingdom: KINGDOM, p_id: old?.id ?? null, p_data: {
          ...subject(form), kind, reason: form.get('reason'), decided_by: form.get('decided_by'), starts_at: fromInput(form.get('start')), ends_at: fromInput(form.get('end')),
          internal_note: form.get('note'), laws: numbers(form, 'laws'), incidents: numbers(form, 'incidents'),
        } }));
      }}>
        <h2>{old ? `${t('editBan')}: ${who(old)}` : t('newBan')}</h2>
        {!old && <Subject />}
        <Field label={t('kind')} hint={t(`hint_${kind}` as Key)}><select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map((k) => <option key={k} value={k}>{t(`ban_${k}` as Key)}</option>)}</select></Field>
        <TimeInput name="start" label={t('start')} value={old?.starts_at ?? now} required />
        <TimeInput name="end" label={t('endsOptional')} value={old?.ends_at ?? null} />
        <Field label={t('reason')}><textarea name="reason" rows={3} maxLength={2000} required defaultValue={old?.reason} /></Field>
        <LawChoice laws={laws} chosen={old?.laws ?? []} />
        {related.length > 0 && <fieldset><legend>{t('relatedIncidents')}</legend>{related.map((i) => (
          <label key={i.id} className="check"><input type="checkbox" name="incidents" value={i.id} defaultChecked={old?.incidents?.includes(i.id)} /><span>{t(i.kind)}, {d(i.happened_at)}: {i.description}</span></label>
        ))}</fieldset>}
        <Field label={t('decidedBy')}><input name="decided_by" required maxLength={200} defaultValue={old?.decided_by ?? 'NAP'} /></Field>
        <Field label={t('internalNote')} hint={t('internalHint')}><textarea name="note" rows={2} maxLength={4000} defaultValue={old?.internal_note ?? ''} /></Field>
        <div className="buttons"><button className="primary" disabled={busy}>{t('saveBan')}</button><button type="button" onClick={cancel}>{t('cancel')}</button></div>
      </form>
      {old && (
        <div>
          <form className="block" onSubmit={upload}>
            <h2>{t('evidence')}</h2>
            <p>{t('evidenceHint')}</p>
            {old.evidence.map((e) => (
              <div key={e.id} className="file">
                {e.url && <img src={e.url} alt={e.caption ?? t('evidence')} />}
                <div className="buttons">
                  <button type="button" disabled={busy} onClick={() => act(() => rpc('save_evidence', { p_penalty: old.id, p_path: e.path, p_caption: e.caption, p_released: !e.released }))}>{t(e.released ? 'hide' : 'release')}</button>
                  <button type="button" disabled={busy} onClick={() => remove(e)}>{t('deletePicture')}</button>
                </div>
              </div>
            ))}
            <input type="file" name="file" accept="image/*" required aria-label={t('addEvidence')} />
            <Field label={t('caption')}><input name="caption" maxLength={200} /></Field>
            <button className="primary" disabled={busy}>{t('addEvidence')}</button>
          </form>
          {!old.lifted_at && old.status !== 'expired' && (
            <form className="block" onSubmit={lift}>
              <h2>{t('liftBan')}</h2>
              <Field label={t('liftReason')}><textarea name="reason" rows={2} maxLength={1000} required /></Field>
              <button disabled={busy}>{t('liftBan')}</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
