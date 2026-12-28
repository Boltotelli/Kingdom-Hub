import { useState } from 'react';
import { db, KINGDOM, ok, rpc, type Kingdom, type Me } from '../api.ts';
import { useT, type Key } from '../i18n.tsx';
import { Field, Loaded, PlayerPicker, Tag, useAction, useLoad, type Person } from '../ui.tsx';

interface Settings { discover: boolean; sending: boolean; last_check_at: string | null; check_error: string | null; send_error: string | null }
interface Code { code: string; state: 'active' | 'expired' | 'used_up' | 'invalid' | 'stopped'; expires_at: string | null; created_at: string }
type Status = 'queued' | 'processing' | 'retry' | 'sent' | 'already_redeemed' | 'not_eligible' | 'failed';
interface Overview {
  recipients: number; players: number; opt_outs: Person[];
  totals: { code: string; status: Status; count: number }[];
  problems: (Person & { code: string; status: Status; result_code: number | null; message: string | null })[];
}

export function Redeemer({ me, kingdom, canWrite }: { me: Me | null; kingdom: Kingdom; canWrite: boolean }) {
  const { t, d, n } = useT();
  const { run, busy, message } = useAction();
  const [person, setPerson] = useState<Person | null>(null);
  const load = useLoad(async () => {
    const [settings, codes, overview] = await Promise.all([
      ok(db.from('redeemer_settings').select('discover, sending, last_check_at, check_error, send_error').eq('kingdom_id', KINGDOM).single()) as Promise<Settings>,
      ok(db.from('gift_codes').select('code, state, expires_at, created_at').eq('kingdom_id', KINGDOM).order('created_at', { ascending: false })) as Promise<Code[]>,
      rpc<Overview>('redeemer_overview', { p_kingdom: KINGDOM }),
    ]);
    return { settings, codes, overview };
  }, []);
  const act = (name: string, args: Record<string, unknown>) => run(async () => { await rpc(name, { p_kingdom: KINGDOM, ...args }); setPerson(null); load.reload(); }, t('saved'));
  const admin = canWrite && (me?.role === 'super_admin' || me?.role === 'kingdom_admin');
  const ownTag = kingdom.alliances.find((a) => a.id === me?.alliance_id)?.tag;
  const mayChange = (p: Person) => admin || canWrite && !!ownTag && p.alliance_tag === ownTag;
  return (
    <>
      <h1>{t('redeemer')}</h1>
      <p>{t('redeemerHint')}</p>
      {message}
      <Loaded from={load}>{({ settings, codes, overview }) => {
        const total = (code: string, ...statuses: Status[]) => overview.totals.filter((x) => x.code === code && statuses.includes(x.status)).reduce((sum, x) => sum + x.count, 0);
        return (
          <>
            <p className="notice" role="status"><strong>{t(settings.sending ? 'sendingOn' : 'sendingOff')}</strong> {t('recipientsNow', { count: n(overview.recipients), all: n(overview.players) })}</p>
            {admin && (
              <div className="buttons">
                <button className={settings.sending ? 'primary' : ''} disabled={busy} onClick={() => act('save_redeemer', { p_discover: settings.discover, p_sending: !settings.sending })}>{t(settings.sending ? 'pauseSending' : 'startSending')}</button>
                <button disabled={busy} onClick={() => act('save_redeemer', { p_discover: !settings.discover, p_sending: settings.sending })}>{t(settings.discover ? 'stopSearch' : 'startSearch')}</button>
              </div>
            )}
            {!settings.sending && admin && <p className="quiet">{t('twoRedeemers')}</p>}
            {settings.last_check_at && <p className="quiet">{t('lastSearch', { time: d(settings.last_check_at) })}</p>}
            {settings.check_error && <p className="notice bad">{t('searchFailed', { error: settings.check_error })}</p>}
            {settings.send_error && <p className="notice bad">{t('sendFailed', { error: settings.send_error })}</p>}

            <h2>{t('codes')}</h2>
            {admin && (
              <form className="filters" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; act('add_gift_code', { p_code: new FormData(form).get('code') }); form.reset(); }}>
                <Field label={t('code')}><input name="code" required minLength={2} maxLength={80} pattern="\s*[A-Za-z0-9_\-]+\s*" autoCapitalize="none" autoComplete="off" spellCheck={false} /></Field>
                <button disabled={busy}>{t('addCode')}</button>
              </form>
            )}
            {codes.length === 0 ? <p className="quiet">{t('noCodes')}</p> : (
              <div className="scroll"><table>
                <thead><tr><th>{t('code')}</th><th>{t('status')}</th><th className="number">{t('red_sent')}</th><th className="number">{t('red_already_redeemed')}</th><th className="number">{t('red_not_eligible')}</th><th className="number">{t('red_failed')}</th><th className="number">{t('red_waiting')}</th>{admin && <th />}</tr></thead>
                <tbody>{codes.map((c) => (
                  <tr key={c.code}>
                    <td><strong>{c.code}</strong></td>
                    <td>{t(`code_${c.state}`)}{c.state === 'active' && c.expires_at && <small className="quiet"> {t('until', { date: d(c.expires_at) })}</small>}</td>
                    {([['sent'], ['already_redeemed'], ['not_eligible'], ['failed'], ['queued', 'processing', 'retry']] as Status[][]).map((s) => <td key={s[0]} className="number">{n(total(c.code, ...s))}</td>)}
                    {admin && <td className="actions">{c.state === 'active' && <button disabled={busy} onClick={() => act('stop_gift_code', { p_code: c.code })}>{t('stopCode')}</button>}</td>}
                  </tr>
                ))}</tbody>
              </table></div>
            )}

            <h2>{t('optOuts')}</h2>
            <p>{t('optOutsHint')}</p>
            {canWrite && (
              <div className="block">
                <PlayerPicker module="redeemer" value={person} onChange={setPerson} />
                {person && (mayChange(person)
                  ? <div className="buttons"><button className="primary" disabled={busy} onClick={() => act('set_redeemer_opt_out', { p_player: person.id, p_out: true })}>{t('optOut')}</button></div>
                  : <p className="quiet">{t('onlyOwnAlliance')}</p>)}
              </div>
            )}
            {overview.opt_outs.length === 0 ? <p className="quiet">{t('noOptOuts')}</p> : (
              <div className="scroll"><table><tbody>{overview.opt_outs.map((p) => (
                <tr key={p.id}><td>{p.name} <small className="quiet">{p.id}</small></td><td><Tag tag={p.alliance_tag} /></td>
                  <td className="actions">{mayChange(p) && <button disabled={busy} onClick={() => act('set_redeemer_opt_out', { p_player: p.id, p_out: false })}>{t('optIn')}</button>}</td></tr>
              ))}</tbody></table></div>
            )}

            {overview.problems.length > 0 && (
              <>
                <h2>{t('problems')}</h2>
                <div className="scroll"><table>
                  <thead><tr><th>{t('name')}</th><th>{t('alliance')}</th><th>{t('code')}</th><th>{t('status')}</th></tr></thead>
                  <tbody>{overview.problems.map((p) => (
                    <tr key={`${p.code}/${p.id}`}><td>{p.name} <small className="quiet">{p.id}</small></td><td><Tag tag={p.alliance_tag} /></td><td>{p.code}</td><td>{t(`red_${p.status}` as Key)} <small className="quiet">{p.message}</small></td></tr>
                  ))}</tbody>
                </table></div>
              </>
            )}
          </>
        );
      }}</Loaded>
    </>
  );
}
