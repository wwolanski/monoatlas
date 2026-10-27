import { CheckIcon, CopyIcon, Cross2Icon, MagnifyingGlassIcon } from "@radix-ui/react-icons";
import { Button, IconButton, Select, TextField, Tooltip } from "@radix-ui/themes";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";

import styles from "@web/shared/ui/components/fields.module.css";

interface PanelHeadingProps { eyebrow?: string; title: string; children?: ReactNode; className?: string; }
interface SearchFieldProps { label: string; placeholder: string; value: string; onChange: (value: string) => void; }
interface FieldSelectOption<Value extends string> { value: Value; label: string; }
interface FieldSelectProps<Value extends string> { label: string; value: Value; onValueChange: (value: Value) => void; options: readonly FieldSelectOption<Value>[]; }
interface CopyButtonProps { value: string; label?: string; }
interface StatusBadgeProps<Tone extends string = string> { children: ReactNode; tone?: Tone; }
interface EmptyStateProps { title: string; children?: ReactNode; }

export function PanelHeading({ eyebrow, title, children, className = "" }: PanelHeadingProps): ReactElement {
  return <div className={`${styles.panelHeading} ${className}`.trim()}>{eyebrow && <span className={styles.sectionLabel}>{eyebrow}</span>}<div className={styles.panelTitleRow}><h2>{title}</h2>{children}</div></div>;
}

export function SearchField({ label, placeholder, value, onChange }: SearchFieldProps): ReactElement {
  return <TextField.Root aria-label={label} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} className={styles.searchField} size="2" variant="soft">
    <TextField.Slot><MagnifyingGlassIcon /></TextField.Slot>
    {value && <TextField.Slot><IconButton size="1" variant="ghost" color="gray" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange("")}><Cross2Icon /></IconButton></TextField.Slot>}
  </TextField.Root>;
}

export function FieldSelect<Value extends string>({ label, value, onValueChange, options }: FieldSelectProps<Value>): ReactElement {
  const handleValueChange = (nextValue: string): void => {
    const selectedOption = options.find((option) => option.value === nextValue);
    if (selectedOption) onValueChange(selectedOption.value);
  };
  return <div className={styles.field}><span className={styles.fieldLabel}>{label}</span><Select.Root value={value} onValueChange={handleValueChange}>
    <Select.Trigger aria-label={label} className={styles.fieldSelect} variant="surface" />
    <Select.Content position="popper">{options.map((option) => <Select.Item key={option.value} value={option.value}>{option.label}</Select.Item>)}</Select.Content>
  </Select.Root></div>;
}

export function CopyButton({ value, label = "Copy" }: CopyButtonProps): ReactElement {
  const [status, setStatus] = useState("");
  useEffect(() => { if (!status) return; const timer = setTimeout(() => setStatus(""), 2200); return () => clearTimeout(timer); }, [status]);
  const copyToClipboard = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(value); setStatus("copied"); } catch { setStatus("error"); }
  };
  return <div><Tooltip content={status === "error" ? "Clipboard unavailable. Select and copy the command below." : "Copy to clipboard"}>
    <Button size="1" variant="soft" color="gray" onClick={() => { void copyToClipboard(); }}>{status === "copied" ? <CheckIcon /> : <CopyIcon />}{status === "copied" ? "Copied" : label}</Button>
  </Tooltip><span className={styles.visuallyHidden} role="status">{status === "error" ? "Clipboard unavailable. Select and copy the command manually." : status === "copied" ? "Copied to clipboard" : ""}</span></div>;
}

export function StatusBadge<Tone extends string>({ children, tone }: StatusBadgeProps<Tone>): ReactElement {
  const toneClasses: Record<string, string | undefined> = {
    success: styles.toneSuccess,
    deterministic: styles.toneDeterministic,
    info: styles.toneInfo,
    "static-approximation": styles.toneStaticApproximation,
    error: styles.toneError,
  };
  return <span className={`${styles.statusBadge} ${toneClasses[tone ?? "neutral"] ?? ""}`}>{children}</span>;
}

export function EmptyState({ title, children }: EmptyStateProps): ReactElement {
  return <div className={styles.emptyState}><MagnifyingGlassIcon /><h3>{title}</h3>{children && <p>{children}</p>}</div>;
}
