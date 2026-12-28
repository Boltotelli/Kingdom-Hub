import { useState } from 'react';
import { db, KINGDOM, ok, rpc, type Alliance, type Kingdom } from '../api.ts';
import { dictionaries, languageNames, useT, type Key } from '../i18n.tsx';
import { Field, Loaded, Tag, useAction, useLoad } from '../ui.tsx';

interface Props { kingdom: Kingdom; reload: () => void }
const BUILT = ['players', 'calendar', 'laws', 'bans', 'castle', 'kvk_ranking', 'buildings', 'event_ministers', 'redeemer'];

export function Alliances({ kingdom, reload }: Props) {
  const { t } = useT();
  const [editing, setEditing] = useState<Alliance | 'new' | null>(null);
  const { run, busy, message } = useAction();
  const old = editing === 'new' ? null : editing;
  return (
    <>
      <div className="title"><h1>{t('alliances')}</h1><button className="primary" onClick={() => setEditing('new')}>{t('addAlliance')}</button></div>
      {editing && (
        <form key={old?.id ?? 'new'} className="block" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          run(async () => {
            await rpc('save_alliance', {
              p_kingdom: KINGDOM, p_tag: old?.tag ?? form.get('tag'), p_name: form.get('name'), p_is_nap: form.has('nap'), p_active: form.has('active'),
            });
            setEditing(null);
            reload();
          }, t('saved'));
        }}>
          <h2>{old ? old.tag : t('addAlliance')}</h2>
          {!old && <Field label={t('tag')} hint={t('tagHint')}><input name="tag" required pattern="\S{1,8}" maxLength={8} autoCapitalize="none" spellCheck={false} /></Field>}
          <Field label={t('name')}><input name="name" required maxLength={60} defaultValue={old?.name} /></Field>
          <label className="check"><input type="checkbox" name="nap" defaultChecked={old?.is_nap ?? true} />{t('nap')}</label>
          <label className="check"><input type="checkbox" name="active" defaultChecked={old?.active ?? true} />{t('shown')}</label>
          <div className="buttons"><button className="primary" disabled={busy}>{t('saveAlliance')}</button><button type="button" onClick={() => setEditing(null)}>{t('cancel')}</button></div>
        </form>
      )}
      {message}
      <div className="scroll"><table>
        <thead><tr><th>{t('tag')}</th><th>{t('name')}</th><th></th><th></th></tr></thead>
        <tbody>{kingdom.alliances.map((a) => (
          <tr key={a.id}>
            <td><Tag tag={a.tag} /></td><td>{a.name}</td><td>{a.active ? (a.is_nap ? t('nap') : '') : t('inactive')}</td>
            <td className="actions"><button onClick={() => setEditing(a)}>{t('edit')}</button></td>
          </tr>
        ))}</tbody>
      </table></div>
    </>
  );
}

export function Modules({ kingdom, reload }: Props) {
  const { t } = useT();
  const { run, busy, message } = useAction();
  const save = (name: string, values: Record<string, unknown>) =>
    run(async () => { await rpc(name, { p_kingdom: KINGDOM, ...values }); reload(); }, t('saved'));
  return (
    <>
      <h1>{t('modules')}</h1>
      <p>{t('modulesHint')}</p>
      {message}
      <ul className="switches">{kingdom.modules.map(({ module, enabled }) => (
        <li key={module}>
          <label className="check">
            <input type="checkbox" checked={enabled} disabled={busy || !BUILT.includes(module)} onChange={() => save('set_module', { p_module: module, p_enabled: !enabled })} />
            {t(`mod_${module}` as Key)}
          </label>
          {!BUILT.includes(module) && <span className="quiet">{t('planned')}</span>}
        </li>
      ))}</ul>
      <h2>{t('language')}</h2>
      <p>{t('languagesHint')}</p>
      <ul className="switches">{Object.keys(dictionaries).map((code) => {
        const on = kingdom.languages.includes(code);
        return (
          <li key={code}><label className="check">
            <input type="checkbox" checked={on} disabled={busy || code === 'en'}
              onChange={() => save('set_languages', { p_languages: on ? kingdom.languages.filter((c) => c !== code) : [...kingdom.languages, code] })} />
            {languageNames[code]}
          </label></li>
        );
      })}</ul>
    </>
  );
}

export function Sync({ canStart }: { canStart: boolean }) {
  const { t, n, d } = useT();
  const { run, busy, message } = useAction();
  const load = useLoad(async () => {
    const [runs, rosters, windows] = await Promise.all([
      ok(db.from('sync_runs').select('*').eq('kingdom_id', KINGDOM).order('started_at', { ascending: false }).limit(10)),
      ok(db.from('roster_sources').select('*').eq('kingdom_id', KINGDOM).order('power', { ascending: false, nullsFirst: false })),
      // A moved window gets a new entry, so the one seen last counts.
      ok(db.from('transfer_windows').select('starts_at, ends_at').order('observed_at', { ascending: false }).limit(1)),
    ]);
    return { runs, rosters, transfer: windows.find((w) => Date.parse(w.ends_at) > Date.now()) };
  }, []);
  return (
    <>
      <div className="title">
        <h1>{t('sync')}</h1>
        <button onClick={load.reload} disabled={load.loading}>{t('refresh')}</button>
        {canStart && <button className="primary" disabled={busy} onClick={() => run(() => rpc('request_sync', { p_kingdom: KINGDOM }), t('syncStarted'))}>{t('startSync')}</button>}
      </div>
      {message}
      <Loaded from={load}>{({ runs, rosters, transfer }) => (
        <>
          {transfer && <p>{t('transferWindow', { from: d(transfer.starts_at), to: d(transfer.ends_at) })}</p>}
          <h2>{t('runs')}</h2>
          <div className="scroll"><table>
            <thead><tr><th>{t('started')}</th><th className="number">{t('rosters')}</th><th className="number">{t('failed')}</th><th className="number">{t('players')}</th><th>{t('problem')}</th></tr></thead>
            <tbody>{runs.map((r) => (
              <tr key={r.id}>
                <td>{d(r.started_at)}</td><td className="number">{r.rosters_ok}</td><td className="number">{r.rosters_failed}</td><td className="number">{n(r.players_seen)}</td>
                <td>{r.error ?? (r.finished_at ? '' : t('running'))}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <h2>{t('alliances')}</h2>
          <div className="scroll"><table>
            <thead><tr><th>{t('tag')}</th><th>{t('name')}</th><th className="number">{t('members')}</th><th>{t('lastSuccess')}</th><th>{t('problem')}</th></tr></thead>
            <tbody>{rosters.map((r) => (
              <tr key={r.tag}>
                <td><Tag tag={r.tag} /></td><td>{r.name}</td><td className="number">{n(r.member_count)}</td>
                <td>{r.last_success_at ? d(r.last_success_at) : t('never')}</td><td>{r.last_error}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}</Loaded>
    </>
  );
}

export function Log() {
  const { t, d } = useT();
  const load = useLoad(() => ok(db.from('audit_events').select('id, action, target, detail, created_at, accounts(username)')
    .order('id', { ascending: false }).limit(200)), []);
  return (
    <>
      <h1>{t('log')}</h1>
      <Loaded from={load}>{(rows) => rows.length === 0 ? <p className="quiet">{t('noLog')}</p> : (
        <div className="scroll"><table>
          <thead><tr><th>{t('time')}</th><th>{t('who')}</th><th>{t('what')}</th><th></th></tr></thead>
          <tbody>{rows.map((e) => (
            <tr key={e.id}>
              <td>{d(e.created_at)}</td>
              <td>{(e.accounts as unknown as { username: string } | null)?.username ?? t('system')}</td>
              <td>{t(`act_${e.action}` as Key)}{e.target && `: ${e.target}`}</td>
              <td className="quiet">{Object.entries(e.detail as object).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ')}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}</Loaded>
    </>
  );
}
