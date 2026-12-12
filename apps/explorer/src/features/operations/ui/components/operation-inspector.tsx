import { BookOpen, Lightbulb, Terminal } from "lucide-react";

import { CopyButton } from "@explorer/shared/ui/components/fields.js";

import styles from "@explorer/features/operations/ui/components/operations-page.module.css";

import type { ReactElement } from "react";

export function OperationInspector({ usage, notes, examples }: {
  usage: string; notes: readonly string[]; examples: readonly string[];
}): ReactElement {
  return <div className={styles.inspector}>
    <h2>Command reference</h2>
    <section><h3><Terminal size={15} aria-hidden="true" />Usage</h3><code className={styles.example}>{usage}</code></section>
    {examples.length > 0 && <section><h3><BookOpen size={15} aria-hidden="true" />Examples</h3><ul className={styles.examples}>
      {examples.map((example) => <li key={example}><code>{example}</code><CopyButton value={example} label="Copy" /></li>)}
    </ul></section>}
    {notes.length > 0 && <section><h3><Lightbulb size={15} aria-hidden="true" />Execution notes</h3><ul className={styles.noteList}>
      {notes.map((note) => <li key={note}>{note}</li>)}</ul></section>}
  </div>;
}
