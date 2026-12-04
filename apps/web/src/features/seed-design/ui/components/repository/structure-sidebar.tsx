import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { PanelHeading } from "@web/shared/ui/components/fields.js";

import styles from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import { ConfigurationTabs } from "@web/features/seed-design/ui/components/configuration/configuration-tabs.js";
import { ServerRuntimeDetails, ServerRuntimeOptions } from "@web/features/seed-design/ui/components/repository/server-runtime-options.js";
import type { RuntimeTarget, ServerRuntimeProps } from "@web/features/seed-design/ui/components/repository/server-runtime-options.types.js";
import workspaceStyles from "@web/features/seed-design/ui/components/repository/structure-workspace.module.css";

import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";

const project = { id: "project", label: "Project", description: "Workspace identity, location and configuration.", identity: { icon: "folder-tree", color: "slate" } };
const repositoryPages = [
  { ...project, description: "Workspaces, system API contracts and tooling for this repository." },
  { id: "seed", label: "Seed", description: "Configure generation and inspect the seed for the entire repository.", identity: { icon: "file-code", color: "slate" } },
];
const decisions = { id: "decisions", label: "Decisions", description: "Architecture choices available at the selected path.", identity: { icon: "workflow", color: "blue" } };
const dependencies = { id: "dependencies", label: "Dependencies", description: "Supported runtimes and allowed package dependencies.", identity: { icon: "network", color: "violet" } };
const serverPages = [
  project,
  { id: "runtime", label: "Runtime", description: "Enable HTTP, scheduled jobs and queue workers for this server.", identity: { icon: "plug-zap", color: "teal" } },
  { id: "api-operations", label: "API operations", description: "Endpoints this server provides under the repository’s API contracts.", identity: { icon: "router", color: "blue" } },
];

export function StructureSidebar({ children }: { children: ReactNode }): ReactElement {
  return <div className={workspaceStyles.sidebar}>{children}</div>;
}

export function OwnerConfiguration({ scopeControl, saveStatus, owner, disabled, unitControl, hasChoices, serverRuntime, children }: {
  scopeControl: ReactNode;
  saveStatus: ReactNode;
  owner?: WorkspaceOwner;
  disabled: boolean;
  unitControl?: ReactNode;
  hasChoices: boolean;
  serverRuntime?: ServerRuntimeProps;
  children: (section: string) => ReactNode;
}): ReactElement {
  const pages = !owner ? repositoryPages : owner.kind === "react-client" && hasChoices ? [project, decisions]
    : owner.kind === "package" ? [project, dependencies] : serverRuntime ? serverPages : [project];
  const includeTests = owner?.kind !== "unmanaged";
  const [category, setCategory] = useState("project");
  const [runtimeTarget, setRuntimeTarget] = useState<RuntimeTarget | null>(null);
  const restoreFocus = useRef<HTMLButtonElement | null>(null);
  const architecture = serverRuntime?.application.server?.architecture;
  const activeRuntimeTarget = runtimeTarget && architecture?.[runtimeTarget.kind] && !disabled && category === "runtime" ? runtimeTarget : null;
  const runtimeOpen = activeRuntimeTarget !== null;
  useLayoutEffect(() => {
    if (!runtimeOpen && restoreFocus.current) {
      restoreFocus.current.focus({ preventScroll: true });
      restoreFocus.current = null;
    }
  }, [runtimeOpen]);
  const closeRuntime = (): void => {
    restoreFocus.current = runtimeTarget?.trigger ?? null;
    setRuntimeTarget(null);
  };
  const selected = (includeTests && category === "tests") || pages.some(({ id }) => id === category) ? category : "project";
  return <div className={styles["configuration-panels"]} data-runtime-open={runtimeOpen} data-repository-workspace="true">
    <div className={styles["configuration-shell"]} data-testid="configuration-shell">
      <PanelHeading className={styles["configuration-panel-heading"]} title="Configuration">{saveStatus}</PanelHeading>
      {scopeControl}
      <fieldset className={styles["configuration-body"]} disabled={disabled}>
        {selected !== "tests" && selected !== "runtime" && selected !== "api-operations" && unitControl}
        <ConfigurationTabs pages={pages} includeTests={includeTests} value={selected} onChange={(id) => {
          setRuntimeTarget(null);
          setCategory(id);
        }}>
          {(id) => id === "runtime" && serverRuntime ? <ServerRuntimeOptions {...serverRuntime} target={activeRuntimeTarget}
            onOpen={(target) => {
              if (target.kind === activeRuntimeTarget?.kind) closeRuntime();
              else setRuntimeTarget(target);
            }} onClose={closeRuntime} /> : children(id)}
        </ConfigurationTabs>
      </fieldset>
    </div>
    {serverRuntime && activeRuntimeTarget && <ServerRuntimeDetails {...serverRuntime} target={activeRuntimeTarget} onClose={closeRuntime} />}
  </div>;
}
