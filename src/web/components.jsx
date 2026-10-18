import { useEffect, useState } from "react";
import { Button, Dialog, IconButton, Select, TextField, Tooltip } from "@radix-ui/themes";
import { CheckIcon, CopyIcon, Cross2Icon, FileTextIcon, InfoCircledIcon, MagnifyingGlassIcon, MixerHorizontalIcon, StackIcon } from "@radix-ui/react-icons";

function useMediaQuery(query) {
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

function PanelDialog({ title, children, icon }) {
  return <Dialog.Root>
    <Dialog.Trigger><Button variant="soft" color="gray" size="2">{icon}{title}</Button></Dialog.Trigger>
    <Dialog.Content className="panel-dialog" maxWidth="420px">
      <div className="dialog-heading"><Dialog.Title>{title}</Dialog.Title><Dialog.Close><IconButton variant="ghost" color="gray" aria-label={`Close ${title}`}><Cross2Icon /></IconButton></Dialog.Close></div>
      <Dialog.Description className="sr-only">{title === "Details" ? "Information about the selected item." : "Adjust your workspace view."}</Dialog.Description>
      {children}
    </Dialog.Content>
  </Dialog.Root>;
}

export function AppShell({ page, sidebar, toolbar, inspector, children, footer }) {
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

export function PanelHeading({ eyebrow, title, children }) {
  return <div className="panel-heading">{eyebrow && <span className="section-label">{eyebrow}</span>}<div className="panel-title-row"><h2>{title}</h2>{children}</div></div>;
}

export function SearchField({ label, placeholder, value, onChange }) {
  return <TextField.Root aria-label={label} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} className="search-field" size="2" variant="soft">
    <TextField.Slot><MagnifyingGlassIcon /></TextField.Slot>
    {value && <TextField.Slot><IconButton size="1" variant="ghost" color="gray" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange("")}><Cross2Icon /></IconButton></TextField.Slot>}
  </TextField.Root>;
}

export function FieldSelect({ label, value, onValueChange, options }) {
  return <div className="field"><span className="field-label">{label}</span><Select.Root value={value} onValueChange={onValueChange}>
    <Select.Trigger aria-label={label} className="field-select" variant="surface" />
    <Select.Content position="popper">{options.map((option) => <Select.Item key={option.value} value={option.value}>{option.label}</Select.Item>)}</Select.Content>
  </Select.Root></div>;
}

export function CopyButton({ value, label = "Copy" }) {
  const [status, setStatus] = useState("");
  useEffect(() => { if (!status) return; const timer = setTimeout(() => setStatus(""), 2200); return () => clearTimeout(timer); }, [status]);
  return <div className="copy-control"><Tooltip content={status === "error" ? "Clipboard unavailable. Select and copy the command below." : "Copy to clipboard"}>
    <Button size="1" variant="soft" color="gray" onClick={async () => {
      try { await navigator.clipboard.writeText(value); setStatus("copied"); } catch { setStatus("error"); }
    }}>{status === "copied" ? <CheckIcon /> : <CopyIcon />}{status === "copied" ? "Copied" : label}</Button>
  </Tooltip><span className="sr-only" role="status">{status === "error" ? "Clipboard unavailable. Select and copy the command manually." : status === "copied" ? "Copied to clipboard" : ""}</span></div>;
}

export function StatusBadge({ children, tone = "neutral" }) {
  return <span className={`status-badge tone-${tone}`}>{children}</span>;
}

export function EmptyState({ title, children }) {
  return <div className="empty-state"><MagnifyingGlassIcon /><h3>{title}</h3>{children && <p>{children}</p>}</div>;
}
