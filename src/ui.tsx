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

// Exact spelling matters: PxL and pxl are two alliances.
export const Tag = ({ tag }: { tag: string | null }) => (tag ? <span className="tag">{tag}</span> : <span className="quiet">–</span>);

// A few choices side by side. The marker slides to the chosen one.
export function Choice<T extends string>({ label, options, value, disabled, onChange }: { label: string; options: { value: T; label: string }[]; value: T; disabled?: boolean; onChange: (value: T) => void }) {
  const index = options.findIndex((o) => o.value === value);
  return (
    <div className="choice" role="group" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      <span className="marker" style={{ width: `calc((100% - 6px) / ${options.length})`, transform: `translateX(${index * 100}%)` }} />
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} disabled={disabled} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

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
      <Field label={t('playerName')} hint={t('pickerHint')}><input type="search" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      {found?.length === 0 && <p className="quiet" role="status">{t('nobodyFound')}</p>}
      {found && found.length > 0 && <ul>{found.map((p) => <li key={p.id}><button type="button" onClick={() => { setText(''); onChange(p); }}>{p.name} <span className="quiet">{p.alliance_tag} {p.id}</span></button></li>)}</ul>}
    </div>
  );
}
