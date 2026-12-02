import { useState, type ReactElement, type ReactNode } from "react";

import { PanelHeading } from "@web/shared/ui/components/fields.js";

import styles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import { ConfigurationTabs } from "@web/features/seed-design/ui/components/configuration/configuration-tabs.js";
import workspaceStyles from "@web/features/seed-design/ui/components/repository/structure-workspace.module.css";

import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";

const project = { id: "project", label: "Project", description: "Workspace identity, location and configuration.", identity: { icon: "folder-tree", color: "slate" } };
const repositoryPages = [
  { ...project, description: "Workspaces, system API contracts and tooling for this repository." },
  { id: "seed", label: "Seed", description: "Configure generation and inspect the seed for the entire repository.", identity: { icon: "file-code", color: "slate" } },
];
const decisions = { id: "decisions", label: "Decisions", description: "Architecture choices available at the selected path.", identity: { icon: "workflow", color: "blue" } };
const dependencies = { id: "dependencies", label: "Dependencies", description: "Supported runtimes and allowed package dependencies.", identity: { icon: "network", color: "violet" } };

export function StructureSidebar({ children }: { children: ReactNode }): ReactElement {
  return <div className={workspaceStyles.sidebar}>{children}</div>;
}

export function OwnerConfiguration({ scopeControl, saveStatus, owner, disabled, unitControl, hasChoices, children }: {
  scopeControl: ReactNode;
  saveStatus: ReactNode;
  owner?: WorkspaceOwner;
  disabled: boolean;
  unitControl?: ReactNode;
  hasChoices: boolean;
  children: (section: string) => ReactNode;
}): ReactElement {
  const pages = !owner ? repositoryPages : owner.kind === "react-client" && hasChoices ? [project, decisions]
    : owner.kind === "package" ? [project, dependencies] : [project];
  const includeTests = owner?.kind !== "unmanaged";
  const [category, setCategory] = useState("project");
  return <div className={styles["configuration-shell"]} data-testid="configuration-shell">
    <PanelHeading className={styles["configuration-panel-heading"]} title="Configuration">{saveStatus}</PanelHeading>
    {scopeControl}
    <fieldset className={styles["configuration-body"]} disabled={disabled}>
      {category !== "tests" && unitControl}
      <ConfigurationTabs pages={pages} includeTests={includeTests} value={(includeTests && category === "tests") || pages.some(({ id }) => id === category) ? category : "project"} onChange={setCategory}>
        {children}
      </ConfigurationTabs>
    </fieldset>
  </div>;
}
