import { useState, type ReactElement } from "react";

import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

interface JsonContractEditorProps { label: string; value: unknown; onSave: (value: unknown) => void; }

export function JsonContractEditor({ label, value, onSave }: JsonContractEditorProps): ReactElement {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [error, setError] = useState<string | null>(null);
  return <details className={styles.card}>
    <summary>{label}</summary>
    <form className={styles.stack} onSubmit={(event) => {
      event.preventDefault();
      try { const parsed: unknown = JSON.parse(text); onSave(parsed); setError(null); }
      catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    }}>
      <label className={styles.field}>{label}<textarea spellCheck={false} value={text} onChange={(event) => setText(event.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit">Save {label.toLowerCase()}</button>
    </form>
  </details>;
}
