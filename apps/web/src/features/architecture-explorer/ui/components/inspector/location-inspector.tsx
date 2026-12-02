import { InfoCircledIcon } from "@radix-ui/react-icons";
import { Tabs } from "@radix-ui/themes";

import { PanelHeading } from "@web/shared/ui/components/fields.js";
import { HelpButton } from "@web/shared/ui/components/help-button.js";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { ReactElement, ReactNode } from "react";

interface LocationInspectorProps {
  title: string;
  subtitle: string;
  icon: ReactNode;
  color: string;
  path: string;
  checkCount: number;
  activeTab: string;
  onTabChange: (tab: string) => void;
  children: ReactNode;
}

export function LocationInspector({ title, subtitle, icon, color, path, checkCount, activeTab, onTabChange, children }: LocationInspectorProps): ReactElement {
  return <>
    <PanelHeading title="Selected location"><HelpButton label="About the location inspector" heading="Selected location">Choose a path to inspect its responsibility, checks and architecture decisions.</HelpButton></PanelHeading>
    <div className={cx("node-identity")}>
      <div className={cx("node-heading")}><span className={cx("node-avatar", `role-${color}`)} aria-hidden="true">{icon}</span>
        <div><h3>{title}</h3><span className={cx("muted node-muted")}>{subtitle}</span></div>
      </div>
      <code className={cx("node-path")} data-testid="node-path">{path}</code>
    </div>
    <Tabs.Root value={activeTab} onValueChange={onTabChange} className={cx("node-inspector-tabs")}>
      <Tabs.List aria-label="Location details">
        <Tabs.Trigger value="overview">Overview</Tabs.Trigger>
        <Tabs.Trigger value="checks">Checks <span className={cx("inspector-tab-count")}>{checkCount}</span></Tabs.Trigger>
        <Tabs.Trigger value="decisions">Decisions</Tabs.Trigger>
        <Tabs.Trigger value="rule">Rule inspector</Tabs.Trigger>
      </Tabs.List>
      {children}
    </Tabs.Root>
  </>;
}

export function RuleInspectorPrompt({ onBrowse }: { onBrowse: () => void }): ReactElement {
  return <div className={cx("node-tab-content rule-inspector-empty")}><InfoCircledIcon /><h3>Select a rule to inspect</h3>
    <p>Choose the magnifying glass beside a check to see why it applies here.</p>
    <button type="button" onClick={onBrowse}>Browse checks</button>
  </div>;
}
