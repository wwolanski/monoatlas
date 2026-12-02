import { useState, type FormEvent, type ReactElement, type ReactNode } from "react";

import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

interface JsonContractEditorProps { icon?: ReactNode; label: string; value: unknown; onSave: (value: unknown) => string | null | void; }

const serialize = (value: unknown): string => JSON.stringify(value, null, 2) ?? "null";

export function JsonContractEditor({ label, value, onSave, icon }: JsonContractEditorProps): ReactElement {
  const source = serialize(value);
  const [observedSource, setObservedSource] = useState(source);
  const [text, setText] = useState(source);
  const [dirty, setDirty] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A pristine editor follows canonical updates. A dirty editor keeps its draft
  // and requires an explicit reload before it can save over a newer contract.
  if (source !== observedSource) {
    setObservedSource(source);
    if (dirty) setStale(true);
    else {
      setText(source);
      setStale(false);
      setError(null);
    }
  }

  const reload = (): void => {
    setObservedSource(source);
    setText(source);
    setDirty(false);
    setStale(false);
    setError(null);
  };

  const save = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (stale) return;
    try {
      const parsed: unknown = JSON.parse(text);
      const issue = onSave(parsed);
      if (issue) { setError(issue); return; }
      setText(serialize(parsed));
      setDirty(false);
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  return <details className={styles.disclosure}>
    <summary>{icon}{label}</summary>
    <form className={styles.stack} onSubmit={save}>
      <label className={styles.field}>{label}<textarea aria-label={label} spellCheck={false} value={text} onChange={(event) => {
        const next = event.target.value;
        setText(next);
        setDirty(next !== source);
        if (next === source) { setStale(false); setError(null); }
      }} /></label>
      {stale && <p role="alert">The contract changed elsewhere. Reload the contract before saving this draft.</p>}
      {error && <p role="alert">{error}</p>}
      {stale && <button type="button" onClick={reload}>Reload contract</button>}
      <button className={styles.save} type="submit" disabled={stale}>Save {label.toLowerCase()}</button>
    </form>
  </details>;
}
