import { CheckIcon, CopyIcon, Cross2Icon, MagnifyingGlassIcon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton, Select, TextField, Tooltip } from "@radix-ui/themes";
import { Fragment, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import styles from "@explorer/shared/ui/components/fields.module.css";

interface PanelHeadingProps { icon?: ReactNode; eyebrow?: string; title: string; children?: ReactNode; className?: string; }
interface SearchFieldProps { type?: "search" | "text"; label: string; placeholder: string; value: string; onChange: (value: string) => void; }
interface FieldSelectOption<Value extends string> { value: Value; label: string; }
interface FieldSelectProps<Value extends string> { label: string; value: Value; onValueChange: (value: Value) => void; options: readonly FieldSelectOption<Value>[]; }
interface CopyButtonProps { value: string; label?: string; hint?: string; }
interface StatusBadgeProps<Tone extends string = string> { children: ReactNode; tone?: Tone; }
interface EmptyStateProps { title: string; children?: ReactNode; }

export function PanelHeading({ icon, eyebrow, title, children, className = "" }: PanelHeadingProps): ReactElement {
  return <div className={`${styles.panelHeading} ${className}`.trim()}>{eyebrow && <span className={styles.sectionLabel}>{eyebrow}</span>}<div className={styles.panelTitleRow}><h2>{icon}{title}</h2>{children}</div></div>;
}

export function PathCode({ path, className }: { path: string; className?: string }): ReactElement {
  return <code className={className}>{path.split(/(?<=\/)/).map((part, index) => <Fragment key={index}>
    {index > 0 && <wbr />}{part}
  </Fragment>)}</code>;
}

export function SearchField({ label, placeholder, value, onChange, type = "text" }: SearchFieldProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
      if (!input.current?.isConnected || input.current.closest('[aria-hidden="true"], [inert]')) return;
      event.preventDefault();
      input.current.focus();
      input.current.select();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);
  const clear = (): void => { onChange(""); input.current?.focus(); };
  return <TextField.Root ref={input} type={type} aria-label={label} aria-keyshortcuts="Control+K Meta+K" placeholder={placeholder}
    value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => {
      if (event.key === "Escape" && value) { event.preventDefault(); clear(); }
    }} className={styles.searchField} size="2" variant="soft">
    <TextField.Slot><MagnifyingGlassIcon aria-hidden="true" /></TextField.Slot>
    <TextField.Slot side="right">{value
      ? <Tooltip content="Clear search (Esc)"><IconButton size="1" variant="ghost" color="gray" aria-label={`Clear ${label.toLowerCase()}`} onClick={clear}><Cross2Icon /></IconButton></Tooltip>
      : <kbd aria-hidden="true" className={styles.searchKey}>{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>}
    </TextField.Slot>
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

export function CopyButton({ value, label = "Copy", hint }: CopyButtonProps): ReactElement {
  const [status, setStatus] = useState("");
  const manualValue = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (status !== "copied") return;
    const timer = setTimeout(() => setStatus(""), 2200);
    return () => clearTimeout(timer);
  }, [status]);
  const copyToClipboard = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(value); setStatus("copied"); } catch { setStatus("error"); }
  };
  return <div><Tooltip content={hint ?? "Copy to clipboard"}>
    <Button ref={trigger} size="1" variant="soft" color="gray" onClick={() => { void copyToClipboard(); }}>{status === "copied" ? <CheckIcon /> : <CopyIcon />}{status === "copied" ? "Copied" : label}</Button>
  </Tooltip><span className={styles.visuallyHidden} role="status">{status === "copied" ? "Copied to clipboard" : ""}</span>
    <Dialog.Root open={status === "error"} onOpenChange={(open) => { if (!open) setStatus(""); }}>
      <Dialog.Content maxWidth="540px" className={styles.manualCopy}
        onOpenAutoFocus={(event) => { event.preventDefault(); manualValue.current?.focus(); manualValue.current?.select(); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus(); }}>
        <Dialog.Title>{label}</Dialog.Title><Dialog.Description>Clipboard access is unavailable. Use your keyboard to copy the selected text.</Dialog.Description>
        <textarea aria-label="Text to copy" ref={manualValue} readOnly value={value} rows={4} />
        <Dialog.Close><Button size="2" variant="soft">Done</Button></Dialog.Close>
      </Dialog.Content>
    </Dialog.Root>
  </div>;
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
