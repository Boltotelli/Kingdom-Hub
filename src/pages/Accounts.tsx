import { useState, type FormEvent } from 'react';
import { db, ok, KINGDOM, rpc, type Account, type Grants, type Kingdom, type Me, type Role } from '../api.ts';
import { useT, type Key } from '../i18n.tsx';
import { USERNAME } from '../lib/credentials.ts';
import { Choice, Field, Loaded, Tag, useAction, useLoad } from '../ui.tsx';

const below: Record<Role, Role[]> = {
  super_admin: ['member', 'alliance_admin', 'kingdom_admin', 'super_admin'],
  kingdom_admin: ['member', 'alliance_admin'],
  alliance_admin: ['member'],
  member: [],
};
const seesAll = (role: Role) => role === 'super_admin' || role === 'kingdom_admin';

const load = () => ok(db.from('accounts')
  .select('id, user_id, username, role, alliance_id, disabled, module_grants(module, level)').order('username')) as Promise<Account[]>;

interface Props { id: string; me: Me; kingdom: Kingdom }

export function Accounts({ id, me, kingdom }: Props) {
  const { t } = useT();
  const [creating, setCreating] = useState(false);
  const [link, setLink] = useState<{ username: string; url: string } | null>(null);
  const { run, busy, message } = useAction();
  const accounts = useLoad(load, []);

  const showLink = (username: string, token: string) =>
    setLink({ username, url: `${location.origin}${location.pathname}#/link/${token}` });

  const create = (form: AccountInput) => run(async () => {
    const token = await rpc<string>('create_account', { p_kingdom: KINGDOM, p_username: form.username, p_role: form.role, p_alliance: form.alliance, p_grants: {} });
    // The link cannot be seen again, so it is on the page before anything else can fail.
    showLink(form.username, token);
    setCreating(false);
    accounts.reload();
    const made = await ok(db.from('accounts').select('id').eq('username', form.username).single());
    location.hash = `#/accounts/${made.id}`;
  });

  // The database replaces all rights at once, so every change starts from what is stored now.
  const update = (account: Account, change: (grants: Grants) => { role?: Role; alliance?: string | null; disabled?: boolean; grants?: Grants }) => run(async () => {
    const now = (await load()).find((a) => a.id === account.id);
    if (!now) throw new Error('not_allowed');
    const grants: Grants = Object.fromEntries(now.module_grants.map((g) => [g.module, g.level]));
    const next = { role: now.role, alliance: now.alliance_id, disabled: now.disabled, grants, ...change(grants) };
    await rpc('update_account', { p_account: now.id, p_role: next.role, p_alliance: next.alliance, p_disabled: next.disabled, p_grants: next.grants });
    accounts.reload();
  }, t('saved'));

  const linkBox = (username?: string) => link && (!username || link.username === username) && <LinkBox key={link.url} {...link} close={() => setLink(null)} />;
  const tag = (a: Account) => <Tag tag={kingdom.alliances.find((x) => x.id === a.alliance_id)?.tag ?? null} />;
  const state = (a: Account) => t(a.disabled ? 'disabled' : a.user_id ? 'ready' : 'waiting');

  function details(account: Account) {
    const editable = account.id !== me.id && below[me.role].includes(account.role);
    const grants: Grants = Object.fromEntries(account.module_grants.map((g) => [g.module, g.level]));
    return (
      <>
        <div className="title">
          <h1>{account.username}</h1>
          {editable && !account.disabled && <button disabled={busy} onClick={() => run(async () => showLink(account.username, await rpc<string>('create_account_link', { p_account: account.id })))}>{t('newLink')}</button>}
        </div>
        <dl className="facts">
          <div><dt>{t('role')}</dt><dd>{t(`role_${account.role}`)}</dd></div>
          <div><dt>{t('alliance')}</dt><dd>{tag(account)}</dd></div>
          <div><dt>{t('status')}</dt><dd>{state(account)}</dd></div>
        </dl>
        {linkBox(account.username)}
        <h2>{t('modules')}</h2>
        {seesAll(account.role) ? <p>{t('allRightsHint')}</p> : (
          <>
            <p>{t('grantsHint')}{editable && !seesAll(me.role) && ` ${t('err_grant_exceeds_own')}`}</p>
            <ul className="switches grants">{kingdom.modules.map(({ module, enabled }) => {
              const name = t(`mod_${module}` as Key);
              const level = grants[module] ?? 'none';
              // Nobody hands out more than they hold, or takes away what is above their own right.
              const own = seesAll(me.role) ? 'write' : me.grants[module];
              const open = editable && own !== undefined && (own === 'write' || level !== 'write');
              return (
                <li key={module}>
                  <span>{name}{!enabled && <small className="quiet">{t('moduleIsOff')}</small>}</span>
                  {open ? (
                    <Choice label={name} value={level} disabled={busy}
                      options={[{ value: 'none', label: t('noAccess') }, { value: 'read', label: t('read') }, ...(own === 'write' ? [{ value: 'write' as const, label: t('write') }] : [])]}
                      onChange={(value) => value !== level && update(account, (now) => {
                        const { [module]: _old, ...rest } = now;
                        return { grants: value === 'none' ? rest : { ...rest, [module]: value } };
                      })} />
                  ) : <span className="quiet">{t(level === 'none' ? 'noAccess' : level)}</span>}
                </li>
              );
            })}</ul>
          </>
        )}
        {message}
        {editable && <AccountForm key={account.id} account={account} me={me} kingdom={kingdom} busy={busy}
          save={({ role, alliance, disabled }) => update(account, () => ({ role, alliance, disabled }))} />}
      </>
    );
  }

  if (id) {
    return (
      <>
        <p><a href="#/accounts">{t('backToAccounts')}</a></p>
        <Loaded from={accounts}>{(rows) => {
          const account = rows.find((a) => a.id === id);
          if (account) return details(account);
          return accounts.loading ? <p className="quiet" role="status">{t('loading')}</p> : <p className="notice bad" role="alert">{t('notFound')}</p>;
        }}</Loaded>
      </>
    );
  }
  return (
    <>
      <div className="title"><h1>{t('accounts')}</h1><button className="primary" onClick={() => setCreating(true)}>{t('newAccount')}</button></div>
      {linkBox()}
      {creating && <AccountForm me={me} kingdom={kingdom} busy={busy} save={create} cancel={() => setCreating(false)} />}
      {message}
      <Loaded from={accounts}>{(rows) => rows.length === 0 ? <p className="quiet">{t('noAccounts')}</p> : (
        <div className="scroll">
          <table>
            <thead><tr><th>{t('username')}</th><th>{t('role')}</th><th>{t('alliance')}</th><th>{t('modules')}</th><th>{t('status')}</th></tr></thead>
            <tbody>{rows.map((a) => (
              <tr key={a.id}>
                <td><a href={`#/accounts/${a.id}`}>{a.username}</a></td>
                <td>{t(`role_${a.role}`)}</td>
                <td>{tag(a)}</td>
                <td>{seesAll(a.role) ? t('allRights')
                  : a.module_grants.map((g) => `${t(`mod_${g.module}` as Key)}: ${t(g.level)}`).join(', ') || t('noAccess')}</td>
                <td>{state(a)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}</Loaded>
    </>
  );
}

function LinkBox({ username, url, close }: { username: string; url: string; close: () => void }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  return (
    <section className="block" role="status">
      <h2>{t('linkReady', { name: username })}</h2>
      <p>{t('linkCopyHint', { name: username })}</p>
      <input readOnly value={url} aria-label={t('linkReady', { name: username })} onFocus={(e) => e.target.select()} />
      <div className="buttons">
        <button className="primary" onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true))}>{t(copied ? 'copied' : 'copy')}</button>
        <button onClick={close}>{t('close')}</button>
      </div>
    </section>
  );
}

interface AccountInput { username: string; role: Role; alliance: string | null; disabled: boolean }
interface FormProps { account?: Account; me: Me; kingdom: Kingdom; busy: boolean; save: (form: AccountInput) => void; cancel?: () => void }

function AccountForm({ account: old, me, kingdom, busy, save, cancel }: FormProps) {
  const { t } = useT();
  const [role, setRole] = useState<Role>(old?.role ?? 'member');
  // The super admin role is fixed: it belongs to no kingdom, so it cannot be given or taken later.
  const roles = below[me.role].filter((r) => !old || (r === 'super_admin') === (old.role === 'super_admin'));
  const fixedAlliance = me.role === 'alliance_admin' ? me.alliance_id : undefined;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save({
      username: old?.username ?? String(form.get('username')).trim().toLowerCase(), role, disabled: form.has('disabled'),
      alliance: fixedAlliance ?? (String(form.get('alliance') ?? '') || null),
    });
  };

  return (
    <form className="block" onSubmit={submit}>
      <h2>{t(old ? 'accountData' : 'newAccount')}</h2>
      {!old && !seesAll(role) && <p>{t('newAccountHint')}</p>}
      {!old && (
        <Field label={t('username')} hint={t('usernameHint')}>
          <input name="username" required pattern={USERNAME.source.replace(/[\^$]/g, '').replace('_.-', '_.\\-')} title={t('usernameHint')} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </Field>
      )}
      <Field label={t('role')}>
        <select value={role} onChange={(e) => setRole(e.target.value as Role)}>{roles.map((r) => <option key={r} value={r}>{t(`role_${r}`)}</option>)}</select>
      </Field>
      {role !== 'super_admin' && fixedAlliance === undefined && (
        <Field label={t('alliance')}>
          <select name="alliance" required={role === 'alliance_admin'} defaultValue={old?.alliance_id ?? ''}>
            <option value="">{t('noAlliance')}</option>
            {kingdom.alliances.map((a) => <option key={a.id} value={a.id}>{a.tag} ({a.name})</option>)}
          </select>
        </Field>
      )}
      {old && <label className="check"><input type="checkbox" name="disabled" defaultChecked={old.disabled} />{t('disableAccount')}</label>}
      <div className="buttons">
        <button className="primary" disabled={busy}>{t(old ? 'save' : 'createAccount')}</button>
        {cancel && <button type="button" onClick={cancel}>{t('cancel')}</button>}
      </div>
    </form>
  );
}
