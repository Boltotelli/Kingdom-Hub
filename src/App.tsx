import { useEffect, useState } from 'react';
import { db, KINGDOM, loadKingdom, rpc, type Kingdom, type Me } from './api.ts';
import { dictionaries, Language, languageNames, useT, type Key } from './i18n.tsx';
import { Accounts } from './pages/Accounts.tsx';
import { Home } from './pages/Home.tsx';
import { AccountLink, SignIn } from './pages/SignIn.tsx';
import { Player, Players } from './pages/Players.tsx';
import { Alliances, Log, Modules, Sync } from './pages/Settings.tsx';
import { Loaded, Shield, useLoad } from './ui.tsx';

function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const update = () => { setRoute(read()); scrollTo(0, 0); };
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);
  return route;
}

// undefined while loading, null when nobody is signed in.
function useMe() {
  const [userId, setUserId] = useState<string | null>();
  useEffect(() => {
    const { data } = db.auth.onAuthStateChange((_, session) => setUserId(session?.user.id ?? null));
    return () => data.subscription.unsubscribe();
  }, []);
  const me = useLoad(async () => (userId ? { me: await rpc<Me | null>('my_account') } : { me: null }), [userId]);
  return { signedIn: Boolean(userId), waiting: userId === undefined, load: me };
}

export function App() {
  const kingdom = useLoad(loadKingdom, []);
  const [chosen, setChosen] = useState(() => localStorage.getItem('language') ?? navigator.language.slice(0, 2));
  const languages = (kingdom.data?.languages ?? ['en']).filter((code) => code in dictionaries);
  const language = languages.includes(chosen) ? chosen : 'en';
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const choose = (code: string) => { localStorage.setItem('language', code); setChosen(code); };
  return (
    <Language value={language}>
      <Loaded from={kingdom}>{(data) => <Shell kingdom={data} reload={kingdom.reload} languages={languages} language={language} choose={choose} />}</Loaded>
    </Language>
  );
}

interface ShellProps { kingdom: Kingdom; reload: () => void; languages: string[]; language: string; choose: (code: string) => void }

function Shell({ kingdom, reload, languages, language, choose }: ShellProps) {
  const { t } = useT();
  const [page = '', argument = ''] = useRoute();
  const { signedIn, waiting, load } = useMe();
  const me = load.data?.me ?? null;

  // The database enforces all of this again. Here it only decides what is worth showing.
  const isSuper = me?.role === 'super_admin';
  const isAdmin = isSuper || me?.role === 'kingdom_admin';
  const playersOn = kingdom.modules.some((m) => m.module === 'players' && m.enabled);
  const level = isAdmin ? 'write' : me?.grants.players;
  const sees = me !== null && playersOn && level !== undefined;
  const writes = sees && level === 'write';

  const pages: { path: string; label: Key; show: boolean }[] = [
    { path: '', label: 'overview', show: true },
    { path: 'players', label: 'players', show: sees },
    { path: 'sync', label: 'sync', show: sees },
    { path: 'accounts', label: 'accounts', show: isAdmin || me?.role === 'alliance_admin' },
    { path: 'alliances', label: 'alliances', show: isSuper },
    { path: 'modules', label: 'modules', show: isSuper },
    { path: 'log', label: 'log', show: isAdmin },
  ];
  const open = pages.find((p) => p.path === page)?.show;

  function content() {
    if (page === 'link') return <AccountLink key={argument} token={argument} />;
    if (page === '') return <Home kingdom={kingdom} />;
    if (waiting) return <p className="quiet" role="status">{t('loading')}</p>;
    if (page === 'login' && !signedIn) return <SignIn />;
    return (
      <Loaded from={load}>{() => {
        if (signedIn && load.loading && !me) return <p className="quiet" role="status">{t('loading')}</p>;
        if (signedIn && !me) return <p className="notice bad" role="alert">{t('noAccount')}</p>;
        if (page === 'login') return <Home kingdom={kingdom} />;
        if (!me) return <SignIn />;
        if (!open) return <p className="notice bad" role="alert">{t('notFound')}</p>;
        if (page === 'players') return argument ? <Player id={Number(argument)} canWrite={writes} /> : <Players />;
        if (page === 'sync') return <Sync canStart={writes} />;
        if (page === 'accounts') return <Accounts me={me} kingdom={kingdom} />;
        if (page === 'alliances') return <Alliances kingdom={kingdom} reload={reload} />;
        if (page === 'modules') return <Modules kingdom={kingdom} reload={reload} />;
        return <Log />;
      }}</Loaded>
    );
  }

  return (
    <div className="shell">
      <header className="rail">
        <a className="brand" href="#/"><Shield tag={`K${KINGDOM}`} size={30} /><span>Kingdom Hub</span></a>
        <nav aria-label="Kingdom Hub">
          {pages.filter((p) => p.show).map((p) => (
            <a key={p.path} href={`#/${p.path}`} aria-current={page === p.path ? 'page' : undefined}>{t(p.label)}</a>
          ))}
        </nav>
        <div className="rail-foot">
          {languages.length > 1 && (
            <select aria-label={t('language')} value={language} onChange={(e) => choose(e.target.value)}>
              {languages.map((code) => <option key={code} value={code}>{languageNames[code]}</option>)}
            </select>
          )}
          <ThemeButton />
          {signedIn
            ? <button onClick={() => db.auth.signOut({ scope: 'local' })}>{t('signOut')}{me && ` (${me.username})`}</button>
            : <a className="button" href="#/login">{t('signIn')}</a>}
        </div>
      </header>
      <main>{content()}</main>
    </div>
  );
}

function ThemeButton() {
  const { t } = useT();
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button onClick={() => {
      document.documentElement.dataset.theme = next;
      localStorage.setItem('theme', next);
      setTheme(next);
    }}>{t(next === 'dark' ? 'useDark' : 'useLight')}</button>
  );
}
