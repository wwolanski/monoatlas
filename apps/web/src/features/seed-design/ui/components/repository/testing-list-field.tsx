import { Plus, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";

import styles from "@web/features/seed-design/ui/components/repository/testing-list-field.module.css";

interface ListState {
  rows: { id: number; value: string }[];
  nextId: number;
}

function reconcileRows(state: ListState, values: readonly string[]): ListState {
  const unused = [...state.rows];
  const matched = values.map((value) => {
    const index = unused.findIndex((row) => row.value === value);
    return index < 0 ? null : unused.splice(index, 1)[0];
  });
  let nextId = state.nextId;
  const rows = values.map((value, index) => {
    const row = matched[index] ?? unused.shift();
    return { id: row?.id ?? nextId++, value };
  });
  return { rows, nextId };
}

export function TestingListField({ label, value, onChange, placeholder }: {
  label: string;
  value: readonly string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
}): ReactElement {
  const [stored, setStored] = useState<ListState>(() => reconcileRows({ rows: [], nextId: 0 }, value));
  const current = stored.rows.length === value.length && stored.rows.every((row, index) => row.value === value[index])
    ? stored : reconcileRows(stored, value);
  if (current !== stored) setStored(current);
  const update = (rows: ListState["rows"], nextId = current.nextId): void => {
    setStored({ rows, nextId });
    onChange(rows.map((row) => row.value));
  };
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
    {current.rows.map(({ id, value: item }, index) => <div className={styles.row} key={id}>
      <input aria-label={`${label} ${index + 1}`} spellCheck={false} value={item} placeholder={placeholder}
        onChange={(event) => update(current.rows.map((row) => row.id === id ? { ...row, value: event.currentTarget.value } : row))}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData("text").replaceAll("\r\n", "\n");
          if (!pasted.includes("\n")) return;
          event.preventDefault();
          const input = event.currentTarget;
          const entries = (item.slice(0, input.selectionStart ?? 0) + pasted + item.slice(input.selectionEnd ?? item.length)).split("\n");
          focusRow.current = index + entries.length - 1;
          const inserted = entries.slice(1).map((entry, offset) => ({ id: current.nextId + offset, value: entry }));
          update([...current.rows.slice(0, index), { id, value: entries[0] }, ...inserted, ...current.rows.slice(index + 1)],
            current.nextId + inserted.length);
        }} />
      <button type="button" aria-label={`Remove ${label.toLowerCase()} ${index + 1}`} onClick={() => {
        focusRow.current = Math.min(index, value.length - 2);
        update(current.rows.filter((row) => row.id !== id));
      }}><X size={14} /></button>
    </div>)}
    <button type="button" ref={add} className={styles.add} aria-label={`Add ${label.toLowerCase()}`} onClick={() => {
      focusRow.current = value.length;
      update([...current.rows, { id: current.nextId, value: "" }], current.nextId + 1);
    }}><Plus size={14} />Add entry</button>
  </fieldset>;
}
