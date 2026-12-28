import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { KINGDOM, rpc } from './api.ts';
import { errorKey, useT } from './i18n.tsx';
import { toCsv, type Cell } from './lib/csv.ts';

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    setState((old) => ({ data: old.data, loading: true }));
    load().then((data) => current && setState({ data, loading: false }), (error) => current && setState({ error, loading: false }));
    return () => { current = false; };
  }, [...deps, round]);
  return { ...state, reload: useCallback(() => setRound((r) => r + 1), []) };
}

export function Loaded<T>({ from, children }: { from: ReturnType<typeof useLoad<T>>; children: (data: T) => ReactNode }) {
  const { t } = useT();
  if (from.error) return <div className="notice bad" role="alert">{t(errorKey(from.error))} <button onClick={from.reload}>{t('retry')}</button></div>;
  if (from.data === undefined) return <p className="quiet" role="status">{t('loading')}</p>;
  return <>{children(from.data)}</>;
}

// Runs one action at a time and keeps its outcome for display.
export function useAction() {
  const { t } = useT();
  const [state, setState] = useState<{ busy: boolean; error?: string; done?: string }>({ busy: false });
  const run = async (action: () => Promise<unknown>, done?: string) => {
    setState({ busy: true });
    try {
      await action();
      setState({ busy: false, done });
    } catch (error) {
      setState({ busy: false, error: t(errorKey(error)) });
    }
  };
  const message = state.error ? <p className="notice bad" role="alert">{state.error}</p>
    : state.done ? <p className="notice good" role="status">{state.done}</p> : null;
  return { run, busy: state.busy, message };
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

// Every alliance gets its own coat of arms, drawn from its exact tag. PxL and pxl therefore look different.
// Heraldry pairs one metal with one colour, which also keeps the contrast high.
const metals = ['#e9e4d4', '#e0a92e'];
const colours = ['#1d4f7c', '#a62b2f', '#2c6b46', '#63397a', '#2b2f38'];
const divisions = [
  'M20 0h20v46H20z', 'M0 0h40v20H0z', 'M0 0h40L0 40z', 'M20 14 40 34v12H0V34z', 'M0 0h20v21H0zM20 21h20v25H20z',
  'M13 0h14v46H13z', 'M0 14h40v13H0z', 'M0 0h9l31 31v11L0 4z', 'M15 0h10v15h15v10H25v21H15V25H0V15h15z',
];
export function Shield({ tag, size = 28 }: { tag: string; size?: number }) {
  let hash = 2166136261;
  for (const char of tag) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619) >>> 0;
  hash = (hash ^ (hash >>> 15)) >>> 0;
  const metal = metals[hash % 2]!, colour = colours[(hash >>> 3) % 5]!, division = divisions[(hash >>> 7) % 9]!;
  const id = `shield-${[...tag].map((c) => c.codePointAt(0)!.toString(16)).join('-')}`;
  const outline = 'M2 2h36v22c0 11-8 17-18 21C10 41 2 35 2 24z';
  return (
    <svg className="shield" width={size} height={size * 1.15} viewBox="0 0 40 46" aria-hidden="true">
      <clipPath id={id}><path d={outline} /></clipPath>
      <g clipPath={`url(#${id})`}><path d="M0 0h40v46H0z" fill={colour} /><path d={division} fill={metal} /></g>
      <path d={outline} fill="none" stroke="var(--ink)" strokeWidth="1.5" />
    </svg>
  );
}

export const Tag = ({ tag }: { tag: string | null }) =>
  tag ? <span className="tag"><Shield tag={tag} size={18} />{tag}</span> : <span className="quiet">–</span>;

export function downloadCsv(name: string, rows: Cell[][]) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv' }));
  link.download = `${name}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// Form fields hold game time, which is UTC, never the time zone of the device.
export const toInput = (iso: string | number | null) => (iso === null ? '' : new Date(iso).toISOString().slice(0, 16));
export const fromInput = (value: FormDataEntryValue | null) => (value ? `${value}:00Z` : null);

export function TimeInput({ name, value, required, label }: { name: string; value: string | number | null; required?: boolean; label: string }) {
  return <Field label={`${label} (UTC)`}><input type="datetime-local" name={name} defaultValue={toInput(value)} required={required} /></Field>;
}

export interface Person { id: number; name: string; alliance_tag: string | null }

// Finds a player by name or ID. The chosen one is reported to the form, typing again takes the choice back.
export function PlayerPicker({ module, value, onChange }: { module: string; value: Person | null; onChange: (person: Person | null) => void }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const [found, setFound] = useState<Person[] | null>(null);
  useEffect(() => {
    if (text.trim().length < 2) { setFound(null); return; }
    let current = true;
    const timer = setTimeout(() => rpc<Person[]>('find_players', { p_kingdom: KINGDOM, p_module: module, p_query: text }).then((list) => current && setFound(list), () => current && setFound([])), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [text, module]);
  if (value) return <p className="picked"><strong>{value.name}</strong> <span className="quiet">{value.alliance_tag} {value.id}</span> <button type="button" onClick={() => onChange(null)}>{t('changePlayer')}</button></p>;
  return (
    <div className="picker">
      <Field label={t('playerName')} hint={t('pickerHint')}><input type="search" value={text} onChange={(e) => setText(e.target.value)} autoFocus /></Field>
      {found?.length === 0 && <p className="quiet" role="status">{t('nobodyFound')}</p>}
      {found && found.length > 0 && <ul>{found.map((p) => <li key={p.id}><button type="button" onClick={() => { setText(''); onChange(p); }}>{p.name} <span className="quiet">{p.alliance_tag} {p.id}</span></button></li>)}</ul>}
    </div>
  );
}
