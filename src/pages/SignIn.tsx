import { useState, type FormEvent } from 'react';
import { accountLink, db } from '../api.ts';
import { useT } from '../i18n.tsx';
import { loginEmail, passwordProblem } from '../lib/credentials.ts';
import { Field, Loaded, useAction, useLoad } from '../ui.tsx';

export function SignIn() {
  const { t } = useT();
  const { run, busy, message } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(async () => {
      const { error } = await db.auth.signInWithPassword({
        email: loginEmail(String(form.get('username'))), password: String(form.get('password')),
      });
      if (error) throw new Error(error.status === 400 ? 'login' : error.message);
    });
  };
  return (
    <form className="sheet" onSubmit={submit}>
      <h1>{t('signIn')}</h1>
      <p>{t('signInHint')}</p>
      <Field label={t('username')}><input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required /></Field>
      <Field label={t('password')}><input name="password" type="password" autoComplete="current-password" required /></Field>
      {message}
      <button className="primary" disabled={busy}>{t('signIn')}</button>
    </form>
  );
}

export function AccountLink({ token }: { token: string }) {
  const { t } = useT();
  const link = useLoad(() => accountLink({ token }), [token]);
  const { run, busy, message } = useAction();
  const [saved, setSaved] = useState(false);
  if (saved) {
    return <div className="sheet"><p className="notice good" role="status">{t('passwordSaved')}</p><a className="button primary" href="#/login">{t('signIn')}</a></div>;
  }
  return (
    <Loaded from={link}>{({ username, is_new }) => (
      <form className="sheet" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const password = String(form.get('password'));
        run(async () => {
          const problem = passwordProblem(password, username);
          if (problem) throw new Error(problem);
          if (password !== form.get('repeat')) throw new Error('passwords_differ');
          await db.auth.signOut({ scope: 'local' }); // Someone else may still be signed in here.
          await accountLink({ token, password });
          setSaved(true);
        });
      }}>
        <h1>{t(is_new ? 'linkNew' : 'linkReset', { name: username })}</h1>
        <p>{t('linkHint')}</p>
        <input type="hidden" name="username" autoComplete="username" value={username} readOnly />
        <Field label={t('password')}><input name="password" type="password" autoComplete="new-password" required /></Field>
        <Field label={t('repeatPassword')}><input name="repeat" type="password" autoComplete="new-password" required /></Field>
        {message}
        <button className="primary" disabled={busy}>{t('savePassword')}</button>
      </form>
    )}</Loaded>
  );
}
