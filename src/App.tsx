import { useEffect, useState } from 'react';
import { db, KINGDOM, loadKingdom, rpc, type Kingdom, type Me } from './api.ts';
import { dictionaries, Language, languageNames, useT, type Key } from './i18n.tsx';
import { Accounts } from './pages/Accounts.tsx';
import { Bans } from './pages/Bans.tsx';
import { Buildings } from './pages/Buildings.tsx';
import { Calendar } from './pages/Calendar.tsx';
import { Castle } from './pages/Castle.tsx';
import { Discord } from './pages/Discord.tsx';
import { Home } from './pages/Home.tsx';
import { Laws } from './pages/Laws.tsx';
import { Ministers } from './pages/Ministers.tsx';
import { Redeemer } from './pages/Redeemer.tsx';
import { Ranking } from './pages/Ranking.tsx';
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
  const on = (module: string) => kingdom.modules.some((m) => m.module === module && m.enabled);
  const reads = (module: string) => me !== null && on(module) && (isAdmin || module in me.grants);
  const writes = (module: string) => reads(module) && (isAdmin || me?.grants[module] === 'write');

  const pages: { path: string; label: Key; show: boolean }[] = [
    { path: '', label: 'overview', show: true },
    { path: 'calendar', label: 'calendar', show: on('calendar') },
    { path: 'laws', label: 'laws', show: on('laws') },
    { path: 'bans', label: 'bans', show: on('bans') },
    { path: 'ministers', label: 'ministers', show: on('event_ministers') },
    { path: 'castle', label: 'castle', show: on('castle') },
    { path: 'ranking', label: 'kvkRanking', show: on('kvk_ranking') },
    { path: 'buildings', label: 'buildings', show: on('buildings') },
    { path: 'players', label: 'players', show: reads('players') },
    { path: 'redeemer', label: 'redeemer', show: reads('redeemer') },
    { path: 'sync', label: 'sync', show: reads('players') },
    { path: 'accounts', label: 'accounts', show: isAdmin || me?.role === 'alliance_admin' },
    { path: 'alliances', label: 'alliances', show: isSuper },
    { path: 'modules', label: 'modules', show: isSuper },
    { path: 'discord', label: 'discord', show: isSuper },
    { path: 'log', label: 'log', show: isAdmin },
  ];
  const open = pages.find((p) => p.path === page)?.show;

  function content() {
    if (page === 'link') return <AccountLink key={argument} token={argument} />;
    const home = <Home kingdom={kingdom} canEdit={isAdmin} reload={reload} />;
    if (page === '') return home;
    if (open && page === 'calendar') return <Calendar me={me} kingdom={kingdom} canWrite={writes('calendar')} />;
    if (open && page === 'laws') return <Laws canRead={reads('laws')} canWrite={writes('laws')} />;
    if (open && page === 'bans') return <Bans canRead={reads('bans')} canWrite={writes('bans')} lawsOn={on('laws')} />;
    if (open && page === 'ministers') return <Ministers me={me} kingdom={kingdom} canWrite={writes('event_ministers')} />;
    if (open && page === 'castle') return <Castle kingdom={kingdom} canWrite={writes('castle')} isSuper={isSuper} />;
    if (open && page === 'ranking') return <Ranking canWrite={writes('kvk_ranking')} napTags={kingdom.alliances.filter((a) => a.is_nap && a.active).map((a) => a.tag)} />;
    if (open && page === 'buildings') return <Buildings kingdom={kingdom} canWrite={writes('buildings')} rankingOn={on('kvk_ranking')} />;
    if (waiting) return <p className="quiet" role="status">{t('loading')}</p>;
    if (page === 'login' && !signedIn) return <SignIn />;
    return (
      <Loaded from={load}>{() => {
        if (signedIn && load.loading && !me) return <p className="quiet" role="status">{t('loading')}</p>;
        if (signedIn && !me) return <p className="notice bad" role="alert">{t('noAccount')}</p>;
        if (page === 'login') return home;
        if (!me) return <SignIn />;
        if (!open) return <p className="notice bad" role="alert">{t('notFound')}</p>;
        if (page === 'players') return argument ? <Player id={Number(argument)} canWrite={writes('players')} /> : <Players />;
        if (page === 'redeemer') return <Redeemer me={me} kingdom={kingdom} canWrite={writes('redeemer')} />;
        if (page === 'sync') return <Sync canStart={writes('players')} />;
        if (page === 'accounts') return <Accounts me={me} kingdom={kingdom} />;
        if (page === 'alliances') return <Alliances kingdom={kingdom} reload={reload} />;
        if (page === 'modules') return <Modules kingdom={kingdom} reload={reload} />;
        if (page === 'discord') return <Discord modules={kingdom.modules.filter((m) => m.enabled).map((m) => m.module)} />;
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
