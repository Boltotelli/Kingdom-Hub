import { useState } from 'react';
import { db, KINGDOM, loadLaws, ok, rpc, type LawVersion } from '../api.ts';
import { useT } from '../i18n.tsx';
import { Field, Loaded, useAction, useLoad } from '../ui.tsx';

interface Draft { law_id: number; number: number; text: string; remove: boolean }

export function Laws({ canRead, canWrite }: { canRead: boolean; canWrite: boolean }) {
  const { t, d } = useT();
  const { run, busy, message } = useAction();
  const [editing, setEditing] = useState<Draft | LawVersion | 'new' | null>(null);
  const [asking, setAsking] = useState(false);
  const load = useLoad(async () => {
    const [versions, drafts] = await Promise.all([
      loadLaws(),
      canRead ? ok(db.from('law_drafts').select('law_id, number, text, remove').eq('kingdom_id', KINGDOM).order('number')) as Promise<Draft[]> : [],
    ]);
    return { current: versions.filter((v) => !v.valid_to), old: versions.filter((v) => v.valid_to), drafts };
  }, [canRead]);
  const act = (action: () => Promise<unknown>, done: string) =>
    run(async () => { await action(); setEditing(null); setAsking(false); load.reload(); }, done);
  const old = editing === 'new' ? null : editing;

  return (
    <>
      <div className="title"><h1>{t('laws')}</h1>{canWrite && <button className="primary" onClick={() => setEditing('new')}>{t('newLaw')}</button>}</div>
      <p>{t('lawsIntro')}</p>
      {editing && (
        <form key={old ? `${old.law_id}` : 'new'} className="block" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          act(() => rpc('save_law_draft', {
            p_kingdom: KINGDOM, p_law: old?.law_id ?? null, p_number: Number(form.get('number')), p_text: form.get('text'), p_remove: form.has('remove'),
          }), t('saved'));
        }}>
          <h2>{old ? `${t('edit')}: ${old.number}` : t('newLaw')}</h2>
          <Field label={t('lawNumber')}><input name="number" type="number" min={1} max={999} required defaultValue={old?.number} /></Field>
          <Field label={t('lawText')}><textarea name="text" rows={4} maxLength={1000} required defaultValue={old?.text} lang="en" /></Field>
          {old && <label className="check"><input type="checkbox" name="remove" defaultChecked={'remove' in old && old.remove} />{t('removeLaw')}</label>}
          <div className="buttons"><button className="primary" disabled={busy}>{t('saveDraft')}</button><button type="button" onClick={() => setEditing(null)}>{t('cancel')}</button></div>
        </form>
      )}
      {message}
      <Loaded from={load}>{({ current, old: archive, drafts }) => (
        <>
          {drafts.length > 0 && (
            <section className="block">
              <h2>{t('drafts')}</h2>
              <p>{t('draftsHint')}</p>
              <ol className="laws">{drafts.map((draft) => (
                <li key={draft.law_id}>
                  <b>{draft.number}</b>
                  <div>
                    <p lang="en">{draft.remove ? <s>{draft.text}</s> : draft.text}{draft.remove && <> <em>{t('removed')}</em></>}</p>
                    {canWrite && <div className="buttons">
                      <button onClick={() => setEditing(draft)}>{t('edit')}</button>
                      <button disabled={busy} onClick={() => act(() => rpc('discard_law_draft', { p_law: draft.law_id }), t('saved'))}>{t('discard')}</button>
                    </div>}
                  </div>
                </li>
              ))}</ol>
              {canWrite && (asking
                ? <div><p>{t('confirmPublish')}</p><div className="buttons">
                    <button className="primary" disabled={busy} onClick={() => act(() => rpc('publish_laws', { p_kingdom: KINGDOM }), t('published'))}>{t('publishYes')}</button>
                    <button onClick={() => setAsking(false)}>{t('cancel')}</button>
                  </div></div>
                : <button className="primary" onClick={() => setAsking(true)}>{t('publishAll', { n: drafts.length })}</button>)}
            </section>
          )}
          {current.length === 0 ? <p className="quiet">{t('noLaws')}</p> : (
            <ol className="laws big">{current.map((law) => (
              <li key={law.law_id}>
                <b>{law.number}</b>
                <div>
                  <p lang="en">{law.text}</p>
                  {canWrite && !drafts.some((draft) => draft.law_id === law.law_id) && <button onClick={() => { setEditing(law); scrollTo(0, 0); }}>{t('edit')}</button>}
                </div>
              </li>
            ))}</ol>
          )}
          {current.length > 0 && <p className="quiet">{t('inForceSince', { date: d(current.map((v) => v.valid_from).sort().at(-1)!) })}</p>}
          {archive.length > 0 && (
            <details>
              <summary>{t('archive')}</summary>
              <ol className="laws">{archive.map((law) => (
                <li key={`${law.law_id}/${law.version}`}><b>{law.number}</b><div><p lang="en">{law.text}</p><small className="quiet">{t('archiveUntil', { from: d(law.valid_from), to: d(law.valid_to) })}</small></div></li>
              ))}</ol>
            </details>
          )}
        </>
      )}</Loaded>
    </>
  );
}
