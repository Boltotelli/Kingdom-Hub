// Line icons on a 24 by 24 grid, named after the pages they lead to.
const paths: Record<string, string> = {
  '': 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  calendar: 'M4 6h16v14H4zM4 10.5h16M8 3.5v4M16 3.5v4',
  laws: 'M6 4h12v16H6zM9 9h6M9 13h6',
  bans: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM6.5 6.5l11 11',
  ministers: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20c.6-4 3.3-5.5 7-5.5s6.4 1.5 7 5.5',
  'kvk-ministers': 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 7.5V12l3 2',
  fdt: 'M12 21c-4 0-6.5-2.6-6.5-6 0-4.5 5-6 4.5-12 4 1.5 8.5 6 8.5 11.5 0 4-2.5 6.5-6.5 6.5z',
  castle: 'M4 20V6h3v3h3V6h4v3h3V6h3v14zM10 20v-5h4v5',
  kvk: 'M5 4l11 11M19 4L8 15M13.5 17.5l4-4M10.5 17.5l-4-4M16 16l4 4M8 16l-4 4',
  buildings: 'M5 20V9l7-5 7 5v11zM5 13h14M12 13v7',
  players: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 19c.4-3.3 2.7-5 6-5s5.6 1.7 6 5M15.5 4.5a3.5 3.5 0 0 1 0 6M17.5 14.5c2 .6 3.2 2.1 3.5 4.5',
  redeemer: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7C9 7 7.5 6 7.5 4.7 7.5 3 11 2.5 12 7zM12 7c3 0 4.5-1 4.5-2.3C16.5 3 13 2.5 12 7z',
  sync: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14',
  accounts: 'M8 14a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 10h9M17 10v4M20.5 10v3',
  alliances: 'M6 21V4M6 5h12l-3 4 3 4H6',
  modules: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  discord: 'M4 5h16v11h-8l-5 4v-4H4zM9 10.5h.01M15 10.5h.01',
  log: 'M5 6h14M5 12h14M5 18h9',
  more: 'M5 7h14M5 12h14M5 17h14',
  light: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4',
  dark: 'M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z',
};

export const Icon = ({ name }: { name: string }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name] ?? paths.log} /></svg>;

export const Crest = () => (
  <svg className="crest" viewBox="0 0 26 30" aria-hidden="true">
    <path d="M2 2h22v14c0 7-5 10-11 12C7 26 2 23 2 16z" fill="none" stroke="currentColor" strokeWidth="2" />
    <path d="M7.5 18V10l3.2 3L13 8.5l2.3 4.5 3.2-3v8z" fill="currentColor" />
  </svg>
);
