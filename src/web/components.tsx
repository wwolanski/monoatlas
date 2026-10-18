import { CheckIcon, CopyIcon, Cross2Icon, FileTextIcon, InfoCircledIcon, MagnifyingGlassIcon, MixerHorizontalIcon, StackIcon } from "@radix-ui/react-icons";
import { Button, Dialog, IconButton, Select, TextField, Tooltip } from "@radix-ui/themes";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";

type PageKind = "structure" | "rules";

interface AppShellProps {
  page: PageKind;
  sidebar: ReactNode;
  toolbar: ReactNode;
  inspector: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

interface PanelDialogProps {
  title: string;
  children: ReactNode;
  icon: ReactNode;
}

interface PanelHeadingProps {
  eyebrow?: string;
  title: string;
  children?: ReactNode;
}

interface SearchFieldProps {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}

interface FieldSelectOption<Value extends string> {
  value: Value;
  label: string;
}

interface FieldSelectProps<Value extends string> {
  label: string;
  value: Value;
  onValueChange: (value: Value) => void;
  options: readonly FieldSelectOption<Value>[];
}

interface CopyButtonProps {
  value: string;
  label?: string;
}

interface StatusBadgeProps<Tone extends string = string> {
  children: ReactNode;
  tone?: Tone;
}

interface EmptyStateProps {
  title: string;
  children?: ReactNode;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const change = () => setMatches(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [query]);
  return matches;
}

function PanelDialog({ title, children, icon }: PanelDialogProps): ReactElement {
  return <Dialog.Root>
    <Dialog.Trigger><Button variant="soft" color="gray" size="2">{icon}{title}</Button></Dialog.Trigger>
    <Dialog.Content className="panel-dialog" maxWidth="420px">
      <div className="dialog-heading"><Dialog.Title>{title}</Dialog.Title><Dialog.Close><IconButton variant="ghost" color="gray" aria-label={`Close ${title}`}><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description className="sr-only">{title === "Details" ? "Information about the selected item." : "Adjust your workspace view."}</Dialog.Description>
      {children}
    </Dialog.Content>
  </Dialog.Root>;
}

export function AppShell({ page, sidebar, toolbar, inspector, children, footer }: AppShellProps): ReactElement {
  const showSidebar = useMediaQuery("(min-width: 860px)");
  const showInspector = useMediaQuery("(min-width: 1180px)");
  const sidebarLabel = page === "structure" ? "Configuration" : "Filters";
  return <div className={`app-shell page-${page}`}>
    <header className="app-topbar">
      <a className="app-brand" href="./structure.html" aria-label="RepoAtlas home"><span className="brand-symbol"><StackIcon /></span><span>RepoAtlas<span className="brand-dot">.</span></span></a>
      <span className="topbar-divider" />
      <nav className="app-nav" aria-label="Main navigation">
        <a href="./structure.html" aria-current={page === "structure" ? "page" : undefined}><StackIcon />Structure</a>
        <a href="./index.html" aria-current={page === "rules" ? "page" : undefined}><FileTextIcon />Rules</a>
      </nav>
      <div className="topbar-end"><span className="local-indicator" /><span>Architecture workspace</span><span className="version-label">v1</span></div>
    </header>
    <div className={`workspace-grid${showSidebar ? " has-sidebar" : ""}${showInspector ? " has-inspector" : ""}`}>
      {showSidebar && <aside className="workspace-sidebar" aria-label={sidebarLabel}>{sidebar}</aside>}
      <main className="workspace-main" aria-label={page === "structure" ? "Repository explorer" : "Rule catalog"}>
        {(!showSidebar || !showInspector) && <div className="mobile-panel-controls">
          {!showSidebar && <PanelDialog title={sidebarLabel} icon={<MixerHorizontalIcon />}>{sidebar}</PanelDialog>}
          {!showInspector && <PanelDialog title="Details" icon={<InfoCircledIcon />}>{inspector}</PanelDialog>}
        </div>}
        <div className="workspace-toolbar">{toolbar}</div>
        <div className="workspace-content">{children}</div>
        {footer && <footer className="workspace-footer">{footer}</footer>}
      </main>
      {showInspector && <aside className="workspace-inspector" aria-label="Inspector">{inspector}</aside>}
    </div>
  </div>;
}

export function PanelHeading({ eyebrow, title, children }: PanelHeadingProps): ReactElement {
  return <div className="panel-heading">{eyebrow && <span className="section-label">{eyebrow}</span>}<div className="panel-title-row"><h2>{title}</h2>{children}</div></div>;
}

export function SearchField({ label, placeholder, value, onChange }: SearchFieldProps): ReactElement {
  return <TextField.Root aria-label={label} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} className="search-field" size="2" variant="soft">
    <TextField.Slot><MagnifyingGlassIcon /></TextField.Slot>
    {value && <TextField.Slot><IconButton size="1" variant="ghost" color="gray" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange("")}><Cross2Icon /></IconButton></TextField.Slot>}
  </TextField.Root>;
}

export function FieldSelect<Value extends string>({ label, value, onValueChange, options }: FieldSelectProps<Value>): ReactElement {
  const handleValueChange = (nextValue: string): void => {
    const selectedOption = options.find((option) => option.value === nextValue);
    if (selectedOption) onValueChange(selectedOption.value);
  };
  return <div className="field"><span className="field-label">{label}</span><Select.Root value={value} onValueChange={handleValueChange}>
    <Select.Trigger aria-label={label} className="field-select" variant="surface" />
    <Select.Content position="popper">{options.map((option) => <Select.Item key={option.value} value={option.value}>{option.label}</Select.Item>)}</Select.Content>
  </Select.Root></div>;
}

export function CopyButton({ value, label = "Copy" }: CopyButtonProps): ReactElement {
  const [status, setStatus] = useState("");
  useEffect(() => { if (!status) return; const timer = setTimeout(() => setStatus(""), 2200); return () => clearTimeout(timer); }, [status]);
  const copyToClipboard = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(value); setStatus("copied"); } catch { setStatus("error"); }
  };
  return <div className="copy-control"><Tooltip content={status === "error" ? "Clipboard unavailable. Select and copy the command below." : "Copy to clipboard"}>
    <Button size="1" variant="soft" color="gray" onClick={() => { void copyToClipboard(); }}>{status === "copied" ? <CheckIcon /> : <CopyIcon />}{status === "copied" ? "Copied" : label}</Button>
  </Tooltip><span className="sr-only" role="status">{status === "error" ? "Clipboard unavailable. Select and copy the command manually." : status === "copied" ? "Copied to clipboard" : ""}</span></div>;
}

export function StatusBadge<Tone extends string>({ children, tone }: StatusBadgeProps<Tone>): ReactElement {
  return <span className={`status-badge tone-${tone ?? "neutral"}`}>{children}</span>;
}

export function EmptyState({ title, children }: EmptyStateProps): ReactElement {
  return <div className="empty-state"><MagnifyingGlassIcon /><h3>{title}</h3>{children && <p>{children}</p>}</div>;
}
