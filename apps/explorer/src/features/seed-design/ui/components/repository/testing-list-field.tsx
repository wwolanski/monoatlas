import { Plus, X } from "lucide-react";
import { useLayoutEffect, useRef, type ReactElement } from "react";

import styles from "@explorer/features/seed-design/ui/components/repository/testing-list-field.module.css";

export function TestingListField({ label, value, onChange, placeholder }: {
  label: string;
  value: readonly string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
}): ReactElement {
  const group = useRef<HTMLFieldSetElement>(null);
  const focusRow = useRef<number | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (focusRow.current === null) return;
    const input = group.current?.querySelectorAll("input")[focusRow.current];
    (input ?? add.current)?.focus();
    focusRow.current = null;
  }, [value]);

  return <fieldset className={styles.group} ref={group}>
    <legend>{label}</legend>
    {value.map((item, index) => <div className={styles.row} key={index}>
      <input aria-label={`${label} ${index + 1}`} spellCheck={false} value={item} placeholder={placeholder}
        onChange={(event) => onChange(value.map((previous, position) => position === index ? event.currentTarget.value : previous))}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData("text").replaceAll("\r\n", "\n");
          if (!pasted.includes("\n")) return;
          event.preventDefault();
          const input = event.currentTarget;
          const entries = (item.slice(0, input.selectionStart ?? 0) + pasted + item.slice(input.selectionEnd ?? item.length)).split("\n");
          focusRow.current = index + entries.length - 1;
          onChange([...value.slice(0, index), ...entries, ...value.slice(index + 1)]);
        }} />
      <button type="button" aria-label={`Remove ${label.toLowerCase()} ${index + 1}`} onClick={() => {
        focusRow.current = Math.min(index, value.length - 2);
        onChange(value.filter((_, position) => position !== index));
      }}><X size={14} /></button>
    </div>)}
    <button type="button" ref={add} className={styles.add} aria-label={`Add ${label.toLowerCase()}`} onClick={() => {
      focusRow.current = value.length;
      onChange([...value, ""]);
    }}><Plus size={14} />Add entry</button>
  </fieldset>;
}
