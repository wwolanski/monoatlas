import { Tabs } from "@radix-ui/themes";
import { ArrowLeft, PanelRight, ShieldCheck } from "lucide-react";

import { CopyButton } from "@web/shared/ui/components/fields.js";
import { HelpButton } from "@web/shared/ui/components/help-button.js";
import { LayersDiagram } from "@web/shared/ui/components/illustration.js";

import styles from "@web/features/architecture-explorer/ui/components/inspector/inspector.module.css";
import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { ReactElement, ReactNode } from "react";

interface LocationInspectorProps {
  title: string;
  subtitle: string;
  icon: ReactNode;
  layer?: string;
  tone?: string;
  path: string;
  checkCount: number;
  activeTab: string;
  onTabChange: (tab: string) => void;
  children: ReactNode;
}

export function LocationInspector({ title, subtitle, icon, layer, tone, path, checkCount, activeTab, onTabChange, children }: LocationInspectorProps): ReactElement {
  return <div className={styles.inspector}>
    <header><PanelRight size={18} /><h1>Inspector</h1>
      <HelpButton label="About the inspector" heading="Selected location">Choose a file or folder in the tree. Overview explains its job, Rules lists what can be checked, and Relationships shows which choices shape it.</HelpButton></header>
    <div key={path} className={styles.scroll}>
      <div className={styles.location}>
        <div className={styles.name} data-tone={tone}>{icon}<h2>{title}</h2><span>{subtitle}</span></div>
        <div className={cx("location-path")}><code data-testid="node-path">{path}</code><CopyButton value={path} hint="Copy path" label="Copy path" /></div>
      </div>
      <Tabs.Root value={activeTab} onValueChange={onTabChange} className={cx("node-inspector-tabs")}>
        <Tabs.List aria-label="Location details">
          <Tabs.Trigger value="overview">Overview</Tabs.Trigger>
          <Tabs.Trigger value={activeTab === "rule" ? "rule" : "checks"}>Rules <span className={cx("inspector-tab-count")}>{checkCount}</span></Tabs.Trigger>
          <Tabs.Trigger value="decisions">Relationships</Tabs.Trigger>
        </Tabs.List>
        <div key={activeTab} data-inspector-content="" className={styles.tabContent}>
          {activeTab === "overview" && <div aria-hidden="true" className={styles.diagram} data-layer={layer ?? tone}><LayersDiagram /></div>}
          {activeTab === "rule" && <button type="button" className={styles.back} onClick={() => onTabChange("checks")}><ArrowLeft size={14} />All rules here</button>}
          {children}
        </div>
      </Tabs.Root>
    </div>
  </div>;
}

export function RuleInspectorPrompt({ onBrowse }: { onBrowse: () => void }): ReactElement {
  return <div className={cx("node-tab-content rule-inspector-empty")}><ShieldCheck size={22} /><h3>Select a rule to inspect</h3>
    <p>Choose the magnifying glass beside a rule to see why it applies here.</p>
    <button type="button" onClick={onBrowse}>Browse rules</button>
  </div>;
}
