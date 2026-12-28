import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { db, KINGDOM, loadKingdom, rpc, type Kingdom, type Me } from './api.ts';
import { dictionaries, Language, languageNames, useT, type Key } from './i18n.tsx';
import { Crest, Icon } from './icons.tsx';
import { Accounts } from './pages/Accounts.tsx';
import { Bans } from './pages/Bans.tsx';
import { Buildings } from './pages/Buildings.tsx';
import { Calendar } from './pages/Calendar.tsx';
import { Castle } from './pages/Castle.tsx';
import { Discord } from './pages/Discord.tsx';
import { Fdt } from './pages/Fdt.tsx';
import { Home } from './pages/Home.tsx';
import { KvkMinisters } from './pages/KvkMinisters.tsx';
import { Laws } from './pages/Laws.tsx';
import { Ministers } from './pages/Ministers.tsx';
import { Redeemer } from './pages/Redeemer.tsx';
import { KvkCenter } from './pages/KvkCenter.tsx';
import { AccountLink, SignIn } from './pages/SignIn.tsx';
import { Player, Players } from './pages/Players.tsx';
import { Alliances, Log, Modules, Sync } from './pages/Settings.tsx';
import { Loaded, useLoad } from './ui.tsx';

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
    { path: 'kvk-ministers', label: 'mod_kvk_ministers', show: on('kvk_ministers') },
    { path: 'fdt', label: 'tyrant', show: on('fdt') },
    { path: 'castle', label: 'castle', show: on('castle') },
    { path: 'kvk', label: 'kvkCenter', show: on('kvk_ranking') },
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
    if (open && page === 'kvk-ministers') return <KvkMinisters canRead={reads('kvk_ministers')} canWrite={writes('kvk_ministers')} admin={isAdmin} />;
    if (open && page === 'fdt') return <Fdt canRead={reads('fdt')} canWrite={writes('fdt')} admin={isAdmin} />;
    if (open && page === 'castle') return <Castle kingdom={kingdom} canWrite={writes('castle')} isSuper={isSuper} />;
    if (open && page === 'kvk') return <KvkCenter view={argument === 'ranking' ? 'ranking' : 'opponent'} canWrite={writes('kvk_ranking')} napTags={kingdom.alliances.filter((a) => a.is_nap && a.active).map((a) => a.tag)} />;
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
        if (page === 'accounts') return <Accounts id={argument} me={me} kingdom={kingdom} />;
        if (page === 'alliances') return <Alliances kingdom={kingdom} reload={reload} />;
        if (page === 'modules') return <Modules kingdom={kingdom} reload={reload} />;
        if (page === 'discord') return <Discord modules={kingdom.modules.filter((m) => m.enabled).map((m) => m.module)} />;
        return <Log />;
      }}</Loaded>
    );
  }

  const shown = pages.filter((p) => p.show);
  const intern = ['players', 'redeemer', 'sync', 'accounts', 'alliances', 'modules', 'discord', 'log'];
  // The bar on phones has room for three pages. The others are behind "More".
  const first = ['', 'calendar', 'kvk'].filter((path) => shown.some((p) => p.path === path));
  const dock = [...first, ...shown.map((p) => p.path).filter((path) => !first.includes(path))].slice(0, 3);
  const link = ({ path, label }: (typeof pages)[number]) => (
    <a key={path} href={`#/${path}`} aria-current={page === path ? 'page' : undefined}><Icon name={path} />{t(label)}</a>
  );
  const settings = (
    <>
      {languages.length > 1 && (
        <select aria-label={t('language')} value={language} onChange={(e) => choose(e.target.value)}>
          {languages.map((code) => <option key={code} value={code}>{languageNames[code]}</option>)}
        </select>
      )}
      <ThemeButton />
      {signedIn
        ? <button className="plain" onClick={() => db.auth.signOut({ scope: 'local' })}>{t('signOut')}{me && ` (${me.username})`}</button>
        : <a className="button primary" href="#/login">{t('signIn')}</a>}
    </>
  );
  const brand = <a className="brand" href="#/"><Crest /><span>Kingdom Hub<small>{t('kingdom')} {KINGDOM}</small></span></a>;

  return (
    <div className="shell">
      <header className="rail">
        {brand}
        <Rail current={page} label={t('overview')}>
          {shown.filter((p) => !intern.includes(p.path)).map(link)}
          {shown.some((p) => intern.includes(p.path)) && <span className="group">{t('administration')}</span>}
          {shown.filter((p) => intern.includes(p.path)).map(link)}
        </Rail>
        <div className="rail-foot">{settings}</div>
      </header>
      <header className="top">{brand}</header>
      <main><div className="page" key={page}>{content()}</div></main>
      <nav className="dock" aria-label={t('overview')}>
        {dock.map((path) => link(shown.find((p) => p.path === path)!))}
        <More key={page} active={!dock.includes(page)}>
          <nav aria-label={t('more')}>{shown.filter((p) => !dock.includes(p.path)).map(link)}</nav>
          <div className="rail-foot">{settings}</div>
        </More>
      </nav>
    </div>
  );
}

// The marker slides from the old page to the new one, so it is clear where you came from.
function Rail({ current, label, children }: { current: string; label: string; children: React.ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const link = nav.current!.querySelector<HTMLElement>('[aria-current]');
    marker.current!.hidden = !link;
    if (link) marker.current!.style.transform = `translateY(${link.offsetTop}px)`;
  });
  return <nav ref={nav} aria-label={label} data-page={current}><span ref={marker} className="marker" />{children}</nav>;
}

function More({ active, children }: { active: boolean; children: React.ReactNode }) {
  const { t } = useT();
  const drawer = useRef<HTMLDialogElement>(null);
  const close = () => drawer.current?.close();
  return (
    <>
      <button className="plain" aria-haspopup="dialog" data-active={active || undefined} onClick={() => drawer.current?.showModal()}><Icon name="more" />{t('more')}</button>
      <dialog ref={drawer} className="drawer" aria-label={t('more')} onClick={(event) => {
        // A click on the dialog itself is one on the dimmed page behind it. Links close it too.
        if (event.target === drawer.current || (event.target as Element).closest('a')) close();
      }}>
        <div>{children}<button className="plain" onClick={close}>{t('close')}</button></div>
      </dialog>
    </>
  );
}

function ThemeButton() {
  const { t } = useT();
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);
  const next = theme === 'dark' ? 'light' : 'dark';
  // There are two of these buttons, one for wide screens and one for phones.
  useEffect(() => {
    const update = () => setTheme(document.documentElement.dataset.theme);
    addEventListener('themechange', update);
    return () => removeEventListener('themechange', update);
  }, []);
  return (
    <button className="plain" onClick={(event) => {
      const root = document.documentElement;
      const { left, top } = event.currentTarget.getBoundingClientRect();
      root.style.setProperty('--x', `${left + 22}px`);
      root.style.setProperty('--y', `${top + 22}px`);
      const change = () => flushSync(() => {
        root.dataset.theme = next;
        localStorage.setItem('theme', next);
        dispatchEvent(new Event('themechange'));
      });
      // The new colours spread from the button. Browsers without view transitions switch at once.
      if ('startViewTransition' in document) document.startViewTransition(change);
      else change();
    }}><Icon name={next} />{t(next === 'dark' ? 'useDark' : 'useLight')}</button>
  );
}
