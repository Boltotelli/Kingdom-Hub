import { createContext, useContext } from 'react';

const en = {
  overview: 'Overview', players: 'Players', accounts: 'Accounts', alliances: 'Alliances', modules: 'Modules', sync: 'Import', log: 'Log',
  signIn: 'Sign in', signOut: 'Sign out', username: 'Username', password: 'Password', language: 'Language',
  useDark: 'Use dark colours', useLight: 'Use light colours',
  kingdom: 'Kingdom', napIntro: 'These alliances keep the peace in our kingdom.', loading: 'Loading…', retry: 'Try again',
  signInHint: 'For alliance leads and officers. If you forgot your password, ask your admin for a new link.',
  linkNew: 'Welcome, {name}', linkReset: 'New password for {name}',
  linkHint: 'Choose a password with at least 10 characters. Afterwards you sign in with your username.',
  repeatPassword: 'Repeat password', savePassword: 'Save password', err_passwords_differ: 'The two passwords are not the same.',
  passwordSaved: 'Password saved. You can sign in now.',
  search: 'Name or player ID', allAlliances: 'All alliances', noAlliance: 'No alliance', allActivity: 'Any activity', activeOnly: 'Active only',
  name: 'Name', playerId: 'Player ID', alliance: 'Alliance', power: 'Power', townCenter: 'Town Center', lastSign: 'Last sign of activity',
  active: 'Active', inactive: 'Inactive', unknown: 'Unknown', exportCsv: 'Export CSV', count: '{n} players', noPlayers: 'No player matches. Change the search or the filters.',
  previous: 'Previous', next: 'Next', back: 'Back to players', note: 'Note', noteHint: 'Only visible to accounts with access to players. The import never changes it.',
  save: 'Save', saved: 'Saved', history: 'Changes', noHistory: 'No changes since the first import.',
  field_name: 'Name', field_alliance: 'Alliance', field_kingdom: 'Kingdom', none: 'none',
  newAccount: 'New account', createAccount: 'Create account', role: 'Role', rights: 'Rights', edit: 'Edit', cancel: 'Cancel', close: 'Close',
  role_super_admin: 'Super admin', role_kingdom_admin: 'Kingdom admin', role_alliance_admin: 'Alliance admin', role_member: 'Officer',
  usernameHint: '3 to 32 characters: small letters, digits, dot, dash or underscore.',
  noAccess: 'No access', read: 'Read', write: 'Read and edit', disabled: 'Disabled', waiting: 'Link not used yet', ready: 'Ready',
  disableAccount: 'Account is disabled', newLink: 'Create new link',
  linkReady: 'One-time link for {name}', linkCopyHint: 'Send this link to {name} only. It works once and expires after 7 days. You cannot see it again.',
  copy: 'Copy link', copied: 'Copied', allRights: 'All modules', noAccounts: 'No accounts yet.',
  tag: 'Tag', tagHint: 'Capital and small letters matter: PxL and pxl are two alliances.', nap: 'NAP member', shown: 'Active', addAlliance: 'Add alliance', saveAlliance: 'Save alliance',
  modulesHint: 'A module that is off is closed for everyone, also for direct requests.', planned: 'Not built yet', on: 'On', off: 'Off',
  languagesHint: 'Languages people can choose. English is always on.',
  startSync: 'Import NAP alliances now', syncStarted: 'Import started. The list updates in about a minute.', refresh: 'Refresh',
  lastSuccess: 'Last import', members: 'Members', problem: 'Problem', runs: 'Latest runs', started: 'Started', rosters: 'Alliances', failed: 'Failed', never: 'Never', running: 'Running',
  time: 'Time (UTC)', who: 'Who', what: 'What', noLog: 'Nothing logged yet.', system: 'System',
  act_account_created: 'Created account', act_account_updated: 'Changed account', act_account_link_created: 'Created one-time link', act_password_set: 'Set password',
  act_module_changed: 'Changed module', act_languages_changed: 'Changed languages', act_alliance_saved: 'Saved alliance',
  mod_players: 'Players', mod_calendar: 'Weekly calendar', mod_laws: 'NAP laws', mod_bans: 'Bans', mod_castle: 'Castle rotation', mod_buildings: 'Buildings',
  mod_kvk_ranking: 'KvK ranking', mod_event_ministers: 'Event ministers', mod_kvk_ministers: 'KvK ministers', mod_fdt: 'FDT', mod_redeemer: 'Gift codes',
  notFound: 'This page does not exist or you have no access to it.', noAccount: 'This login has no active account. Ask your admin.',
  err_login: 'Username or password is wrong.', err_link_invalid: 'This link was already used or has expired. Ask your admin for a new one.',
  err_password_short: 'Use at least 10 characters.', err_password_long: 'Use at most 72 characters.', err_password_has_username: 'The password must not contain your username.',
  err_password_weak: 'This password is too easy to guess. Choose another one.',
  err_not_allowed: 'You do not have the right to do this.', err_grant_exceeds_own: 'You can only give rights that you have yourself.',
  err_sync_recently_started: 'An import ran less than five minutes ago. Try again shortly.', err_accounts_username_key: 'This username is taken.',
  err_accounts_username_check: 'This username is not valid.', err_other: 'That did not work. Check your connection and try again.',
};
export type Key = keyof typeof en;

const de: Record<Key, string> = {
  overview: 'Übersicht', players: 'Spieler', accounts: 'Konten', alliances: 'Allianzen', modules: 'Module', sync: 'Import', log: 'Protokoll',
  signIn: 'Anmelden', signOut: 'Abmelden', username: 'Benutzername', password: 'Passwort', language: 'Sprache',
  useDark: 'Dunkle Farben nutzen', useLight: 'Helle Farben nutzen',
  kingdom: 'Kingdom', napIntro: 'Diese Allianzen halten den Frieden in unserem Kingdom.', loading: 'Lädt…', retry: 'Erneut versuchen',
  signInHint: 'Für Allianzleitungen und Offiziere. Passwort vergessen? Lass dir von deinem Admin einen neuen Link geben.',
  linkNew: 'Willkommen, {name}', linkReset: 'Neues Passwort für {name}',
  linkHint: 'Wähle ein Passwort mit mindestens 10 Zeichen. Danach meldest du dich mit deinem Benutzernamen an.',
  repeatPassword: 'Passwort wiederholen', savePassword: 'Passwort speichern', err_passwords_differ: 'Die beiden Passwörter stimmen nicht überein.',
  passwordSaved: 'Passwort gespeichert. Du kannst dich jetzt anmelden.',
  search: 'Name oder Spieler-ID', allAlliances: 'Alle Allianzen', noAlliance: 'Keine Allianz', allActivity: 'Jede Aktivität', activeOnly: 'Nur aktive',
  name: 'Name', playerId: 'Spieler-ID', alliance: 'Allianz', power: 'Power', townCenter: 'Town Center', lastSign: 'Letztes Lebenszeichen',
  active: 'Aktiv', inactive: 'Inaktiv', unknown: 'Unbekannt', exportCsv: 'CSV exportieren', count: '{n} Spieler', noPlayers: 'Kein Spieler passt. Ändere Suche oder Filter.',
  previous: 'Zurück', next: 'Weiter', back: 'Zurück zu den Spielern', note: 'Notiz', noteHint: 'Nur für Konten mit Zugriff auf Spieler sichtbar. Der Import ändert sie nie.',
  save: 'Speichern', saved: 'Gespeichert', history: 'Änderungen', noHistory: 'Keine Änderungen seit dem ersten Import.',
  field_name: 'Name', field_alliance: 'Allianz', field_kingdom: 'Kingdom', none: 'keine',
  newAccount: 'Neues Konto', createAccount: 'Konto anlegen', role: 'Rolle', rights: 'Rechte', edit: 'Bearbeiten', cancel: 'Abbrechen', close: 'Schließen',
  role_super_admin: 'Super Admin', role_kingdom_admin: 'Kingdom-Admin', role_alliance_admin: 'Allianz-Admin', role_member: 'Offizier',
  usernameHint: '3 bis 32 Zeichen: Kleinbuchstaben, Ziffern, Punkt, Bindestrich oder Unterstrich.',
  noAccess: 'Kein Zugriff', read: 'Lesen', write: 'Lesen und bearbeiten', disabled: 'Gesperrt', waiting: 'Link noch nicht genutzt', ready: 'Bereit',
  disableAccount: 'Konto ist gesperrt', newLink: 'Neuen Link erstellen',
  linkReady: 'Einmal-Link für {name}', linkCopyHint: 'Schicke diesen Link nur an {name}. Er gilt einmal und läuft nach 7 Tagen ab. Du kannst ihn später nicht mehr ansehen.',
  copy: 'Link kopieren', copied: 'Kopiert', allRights: 'Alle Module', noAccounts: 'Noch keine Konten.',
  tag: 'Kürzel', tagHint: 'Groß- und Kleinschreibung zählt: PxL und pxl sind zwei Allianzen.', nap: 'NAP-Mitglied', shown: 'Aktiv', addAlliance: 'Allianz hinzufügen', saveAlliance: 'Allianz speichern',
  modulesHint: 'Ein ausgeschaltetes Modul ist für alle gesperrt, auch für direkte Anfragen.', planned: 'Noch nicht gebaut', on: 'An', off: 'Aus',
  languagesHint: 'Sprachen, die zur Wahl stehen. Englisch ist immer an.',
  startSync: 'NAP-Allianzen jetzt importieren', syncStarted: 'Import gestartet. Die Liste ist in etwa einer Minute aktuell.', refresh: 'Aktualisieren',
  lastSuccess: 'Letzter Import', members: 'Mitglieder', problem: 'Problem', runs: 'Letzte Läufe', started: 'Start', rosters: 'Allianzen', failed: 'Fehler', never: 'Nie', running: 'Läuft',
  time: 'Zeit (UTC)', who: 'Wer', what: 'Was', noLog: 'Noch keine Einträge.', system: 'System',
  act_account_created: 'Konto angelegt', act_account_updated: 'Konto geändert', act_account_link_created: 'Einmal-Link erstellt', act_password_set: 'Passwort gesetzt',
  act_module_changed: 'Modul geändert', act_languages_changed: 'Sprachen geändert', act_alliance_saved: 'Allianz gespeichert',
  mod_players: 'Spieler', mod_calendar: 'Wochenkalender', mod_laws: 'NAP-Regeln', mod_bans: 'Banns', mod_castle: 'Castle-Rotation', mod_buildings: 'Gebäude',
  mod_kvk_ranking: 'KvK-Rangliste', mod_event_ministers: 'Event-Minister', mod_kvk_ministers: 'KvK-Minister', mod_fdt: 'FDT', mod_redeemer: 'Gift Codes',
  notFound: 'Diese Seite gibt es nicht oder du hast keinen Zugriff.', noAccount: 'Zu diesem Login gibt es kein aktives Konto. Frag deinen Admin.',
  err_login: 'Benutzername oder Passwort ist falsch.', err_link_invalid: 'Dieser Link wurde schon benutzt oder ist abgelaufen. Lass dir von deinem Admin einen neuen geben.',
  err_password_short: 'Nimm mindestens 10 Zeichen.', err_password_long: 'Nimm höchstens 72 Zeichen.', err_password_has_username: 'Das Passwort darf deinen Benutzernamen nicht enthalten.',
  err_password_weak: 'Dieses Passwort ist zu leicht zu erraten. Wähle ein anderes.',
  err_not_allowed: 'Dazu fehlt dir das Recht.', err_grant_exceeds_own: 'Du kannst nur Rechte vergeben, die du selbst hast.',
  err_sync_recently_started: 'Der letzte Import ist keine fünf Minuten her. Versuch es gleich noch einmal.', err_accounts_username_key: 'Dieser Benutzername ist vergeben.',
  err_accounts_username_check: 'Dieser Benutzername ist ungültig.', err_other: 'Das hat nicht geklappt. Prüfe deine Verbindung und versuch es erneut.',
};

export const dictionaries: Record<string, Record<Key, string>> = { en, de };
export const languageNames: Record<string, string> = { en: 'English', de: 'Deutsch' };

export type Translate = (key: Key, values?: Record<string, string | number>) => string;
export const translator = (language: string): Translate => (key, values = {}) =>
  (dictionaries[language] ?? en)[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));

export function errorKey(error: unknown): Key {
  const message = error instanceof Error ? error.message : '';
  return (Object.keys(en) as Key[]).find((key) => key.startsWith('err_') && message.includes(key.slice(4))) ?? 'err_other';
}

export const Language = createContext('en');
export function useT() {
  const language = useContext(Language);
  const number = new Intl.NumberFormat(language);
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC', hourCycle: 'h23' });
  return {
    t: translator(language),
    n: (value: number | null) => (value === null ? '–' : number.format(value)),
    // Game time is UTC everywhere.
    d: (value: string | null) => (value === null ? '–' : `${date.format(new Date(value))} UTC`),
  };
}
