import { Switch } from "@radix-ui/themes";
import { ChevronDown, ChevronRight, Search, X } from "lucide-react";
import { Accordion, Tabs, Tooltip } from "radix-ui";

import type { ReactElement, ReactNode } from "react";

export function Toggle({ label, description, checked, onChange }: {
  label: string; description?: string; checked: boolean; onChange: (value: boolean) => void;
}): ReactElement {
  return <Switch size="1" aria-label={label} aria-description={description} checked={checked} onCheckedChange={onChange} />;
}

function Hint({ children, text }: { children: ReactElement; text: string }): ReactElement {
  return <Tooltip.Root><Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal><Tooltip.Content className="hint" sideOffset={7} collisionPadding={10}>{text}<Tooltip.Arrow /></Tooltip.Content></Tooltip.Portal>
  </Tooltip.Root>;
}

export function IconButton({ label, children, onClick, disabled }: {
  label: string; children: ReactNode; onClick: () => void; disabled?: boolean;
}): ReactElement {
  return <Hint text={label}><button type="button" className="icon-button" aria-label={label} disabled={disabled} onClick={onClick}>{children}</button></Hint>;
}

export function SearchBox({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }): ReactElement {
  return <label className="search-box"><Search /><input aria-label={label} placeholder={label} value={value}
    onChange={(event) => onChange(event.target.value)} />
    {value && <button type="button" aria-label="Clear search" onClick={() => onChange("")}><X /></button>}</label>;
}

export function Sections({ sections }: { sections: { title: string; content: ReactNode }[] }): ReactElement {
  return <Accordion.Root type="multiple" className="sections">{sections.map(({ title, content }) =>
    <Accordion.Item key={title} value={title}><Accordion.Header><Accordion.Trigger>{title}<ChevronDown /></Accordion.Trigger></Accordion.Header>
      <Accordion.Content>{content}</Accordion.Content></Accordion.Item>)}</Accordion.Root>;
}

export function TabPanel({ value, onChange, items }: {
  value: string; onChange: (key: string) => void; items: { key: string; label: ReactNode; content: ReactNode }[];
}): ReactElement {
  return <Tabs.Root value={value} onValueChange={onChange} className="tabs">
    <Tabs.List aria-label="Inspector views">{items.map((item) => <Tabs.Trigger key={item.key} value={item.key}>{item.label}</Tabs.Trigger>)}</Tabs.List>
    {items.map((item) => <Tabs.Content key={item.key} value={item.key}>{item.content}</Tabs.Content>)}
  </Tabs.Root>;
}

export function Row({ children, onClick, selected }: { children: ReactNode; onClick: () => void; selected?: boolean }): ReactElement {
  return <button type="button" className="row" aria-pressed={selected} onClick={onClick}>{children}<ChevronRight /></button>;
}
