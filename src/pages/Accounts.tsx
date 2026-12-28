import { useState, type FormEvent } from 'react';
import { db, ok, KINGDOM, rpc, type Account, type Grants, type Kingdom, type Me, type Role } from '../api.ts';
import { useT, type Key } from '../i18n.tsx';
import { USERNAME } from '../lib/credentials.ts';
import { Field, Loaded, Tag, useAction, useLoad } from '../ui.tsx';

const below: Record<Role, Role[]> = {
  super_admin: ['member', 'alliance_admin', 'kingdom_admin', 'super_admin'],
  kingdom_admin: ['member', 'alliance_admin'],
  alliance_admin: ['member'],
  member: [],
};
const seesAll = (role: Role) => role === 'super_admin' || role === 'kingdom_admin';

export function Accounts({ me, kingdom }: { me: Me; kingdom: Kingdom }) {
  const { t } = useT();
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const [link, setLink] = useState<{ username: string; url: string } | null>(null);
  const { run, busy, message } = useAction();
  const accounts = useLoad(() => ok(db.from('accounts')
    .select('id, user_id, username, role, alliance_id, disabled, module_grants(module, level)').order('username')) as Promise<Account[]>, []);

  const showLink = (username: string, token: string) =>
    setLink({ username, url: `${location.origin}${location.pathname}#/link/${token}` });

  const save = (form: AccountInput) => run(async () => {
    const values = { p_role: form.role, p_alliance: form.alliance, p_grants: form.grants };
    if (editing === 'new') {
      showLink(form.username, await rpc<string>('create_account', { ...values, p_kingdom: KINGDOM, p_username: form.username }));
    } else if (editing) {
      await rpc('update_account', { ...values, p_account: editing.id, p_disabled: form.disabled });
    }
    setEditing(null);
    accounts.reload();
  }, t('saved'));

  return (
    <>
      <div className="title"><h1>{t('accounts')}</h1><button className="primary" onClick={() => setEditing('new')}>{t('newAccount')}</button></div>
      {link && <LinkBox key={link.url} {...link} close={() => setLink(null)} />}
      {editing && <AccountForm key={editing === 'new' ? 'new' : editing.id} account={editing} me={me} kingdom={kingdom} busy={busy} save={save} cancel={() => setEditing(null)} />}
      {message}
      <Loaded from={accounts}>{(rows) => rows.length === 0 ? <p className="quiet">{t('noAccounts')}</p> : (
        <div className="scroll">
          <table>
            <thead><tr><th>{t('username')}</th><th>{t('role')}</th><th>{t('alliance')}</th><th>{t('rights')}</th><th></th><th></th></tr></thead>
            <tbody>{rows.map((a) => (
              <tr key={a.id}>
                <td>{a.username}</td>
                <td>{t(`role_${a.role}`)}</td>
                <td><Tag tag={kingdom.alliances.find((x) => x.id === a.alliance_id)?.tag ?? null} /></td>
                <td>{seesAll(a.role) ? t('allRights')
                  : a.module_grants.map((g) => `${t(`mod_${g.module}` as Key)}: ${t(g.level)}`).join(', ') || t('noAccess')}</td>
                <td>{t(a.disabled ? 'disabled' : a.user_id ? 'ready' : 'waiting')}</td>
                <td className="actions">{a.id !== me.id && below[me.role].includes(a.role) && (
                  <>
                    <button onClick={() => setEditing(a)}>{t('edit')}</button>
                    {!a.disabled && <button disabled={busy} onClick={() => run(async () => showLink(a.username, await rpc<string>('create_account_link', { p_account: a.id })))}>{t('newLink')}</button>}
                  </>
                )}</td>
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

interface AccountInput { username: string; role: Role; alliance: string | null; disabled: boolean; grants: Grants }
interface FormProps { account: Account | 'new'; me: Me; kingdom: Kingdom; busy: boolean; save: (form: AccountInput) => void; cancel: () => void }

function AccountForm({ account, me, kingdom, busy, save, cancel }: FormProps) {
  const { t } = useT();
  const old = account === 'new' ? null : account;
  const [role, setRole] = useState<Role>(old?.role ?? 'member');
  // The super admin role is fixed: it belongs to no kingdom, so it cannot be given or taken later.
  const roles = below[me.role].filter((r) => !old || (r === 'super_admin') === (old.role === 'super_admin'));
  const fixedAlliance = me.role === 'alliance_admin' ? me.alliance_id : undefined;
  const modules = kingdom.modules.filter((m) => m.enabled && (seesAll(me.role) || me.grants[m.module]));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    // Rights that are not on this form stay as they are.
    const grants: Grants = Object.fromEntries(old?.module_grants.map((g) => [g.module, g.level]) ?? []);
    if (!seesAll(role)) {
      for (const { module } of modules) {
        const level = form.get(`grant_${module}`);
        if (level === 'read' || level === 'write') grants[module] = level;
        else delete grants[module];
      }
    }
    save({
      username: old?.username ?? String(form.get('username')).trim().toLowerCase(), role, disabled: form.has('disabled'),
      alliance: fixedAlliance ?? (String(form.get('alliance') ?? '') || null), grants,
    });
  };

  return (
    <form className="block" onSubmit={submit}>
      <h2>{old ? old.username : t('newAccount')}</h2>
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
      {!seesAll(role) && modules.map(({ module }) => (
        <Field key={module} label={`${t('rights')}: ${t(`mod_${module}` as Key)}`}>
          <select name={`grant_${module}`} defaultValue={old?.module_grants.find((g) => g.module === module)?.level ?? ''}>
            <option value="">{t('noAccess')}</option>
            <option value="read">{t('read')}</option>
            {(seesAll(me.role) || me.grants[module] === 'write') && <option value="write">{t('write')}</option>}
          </select>
        </Field>
      ))}
      {old && <label className="check"><input type="checkbox" name="disabled" defaultChecked={old.disabled} />{t('disableAccount')}</label>}
      <div className="buttons">
        <button className="primary" disabled={busy}>{t(old ? 'save' : 'createAccount')}</button>
        <button type="button" onClick={cancel}>{t('cancel')}</button>
      </div>
    </form>
  );
}
