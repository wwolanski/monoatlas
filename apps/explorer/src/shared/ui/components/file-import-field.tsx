import { FileJson, Upload } from "lucide-react";
import { useId, useRef, useState, type ReactElement } from "react";

import styles from "@explorer/shared/ui/components/file-import-field.module.css";

export function FileImportField({ label, inputLabel, hint, onFile }: {
  label: string;
  inputLabel: string;
  hint: string;
  onFile: (file: File) => void;
}): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [dragging, setDragging] = useState(false);
  return <div className={styles.importField} data-dragging={dragging}
    onDragOver={(event) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDragging(true);
    }}
    onDragLeave={(event) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
    }}
    onDrop={(event) => {
      event.preventDefault();
      setDragging(false);
      const file = event.dataTransfer.files[0];
      if (file) onFile(file);
    }}>
    <button type="button" className={styles.trigger} aria-label={label} aria-describedby={hintId} onClick={() => input.current?.click()}>
      <span className={styles.mark} aria-hidden="true"><FileJson size={21} strokeWidth={1.6} /></span>
      <span className={styles.text}><strong>{label}</strong><span id={hintId}>{hint}</span></span>
      <Upload aria-hidden="true" size={16} className={styles.upload} />
    </button>
    <input ref={input} hidden type="file" aria-label={inputLabel} accept="application/json,.json" onChange={(event) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) onFile(file);
    }} />
  </div>;
}
