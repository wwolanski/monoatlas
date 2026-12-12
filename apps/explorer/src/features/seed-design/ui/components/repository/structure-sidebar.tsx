import { SlidersHorizontal } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { packageResponsibilities } from "@explorer/shared/ui/architecture/model/workspace-presentation.js";
import { EducationHelp } from "@explorer/shared/ui/components/education-help.js";
import { PanelHeading } from "@explorer/shared/ui/components/fields.js";

import { ConfigurationDetail } from "@explorer/features/seed-design/ui/components/configuration/configuration-detail.js";
import { ConfigurationItem } from "@explorer/features/seed-design/ui/components/configuration/configuration-item.js";
import styles from "@explorer/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import { ConfigurationTabs } from "@explorer/features/seed-design/ui/components/configuration/configuration-tabs.js";
import { RepositoryPackageEditor } from "@explorer/features/seed-design/ui/components/repository/repository-package-editor.js";
import { ServerRuntimeDetails, ServerRuntimeOptions } from "@explorer/features/seed-design/ui/components/repository/server-runtime-options.js";
import type { RuntimeTarget, ServerRuntimeProps } from "@explorer/features/seed-design/ui/components/repository/server-runtime-options.types.js";
import workspaceStyles from "@explorer/features/seed-design/ui/components/repository/structure-workspace.module.css";

import type { WorkspaceOwner } from "@explorer/shared/ui/architecture/model/workspace-owner.types.js";
import type { RepositoryPackage } from "@monoatlas/analyzer/architecture";

const project = { id: "project", label: "Project", description: "Workspace identity, location and configuration.", identity: { icon: "folder-tree", color: "slate" } };
const repositoryPages = [
  { ...project, description: "Workspaces, system API contracts and tooling for this repository." },
  { id: "seed", label: "Seed", description: "Configure generation and inspect the seed for the entire repository.", identity: { icon: "file-code", color: "slate" } },
];
const decisions = { id: "decisions", label: "Decisions", description: "Architecture choices available at the selected path.", identity: { icon: "workflow", color: "blue" } };
const dependencies = { id: "dependencies", label: "Dependencies", description: "Supported runtimes and allowed package dependencies.", identity: { icon: "network", color: "violet" } };
const packageSections = {
  project: { label: "Package contract", identity: { icon: "package", color: "amber" },
    summary: "Declare what the package exposes and how it is distributed.",
    guide: "Choose a responsibility that matches how consumers use this code. MonoAtlas uses that responsibility to set the public entries, layout and default runtimes. Built packages publish from dist/. Private source packages are imported from src/." },
  dependencies: { label: "Runtimes and dependencies", identity: dependencies.identity,
    summary: "Declare where the package runs and which dependencies it may import.",
    guide: "Supported runtimes describe where consumers can execute this package. The dependency policy can allow every npm package or restrict imports to the names you explicitly declare." },
} as const;
const serverPages = [
  project,
  { id: "runtime", label: "Runtime", description: "Enable HTTP, scheduled jobs and queue workers for this server.", identity: { icon: "plug-zap", color: "teal" } },
  { id: "api-operations", label: "API operations", description: "Endpoints this server provides under the repository’s API contracts.", identity: { icon: "router", color: "blue" } },
];

export function StructureSidebar({ children }: { children: ReactNode }): ReactElement {
  return <div className={workspaceStyles.sidebar}>{children}</div>;
}

export function OwnerConfiguration({ initialCategory, scopeControl, saveStatus, owner, disabled, unitControl, hasChoices, serverRuntime, packageSettings, children }: {
  initialCategory: "project" | "seed";
  scopeControl: ReactNode;
  saveStatus: ReactNode;
  owner?: WorkspaceOwner;
  disabled: boolean;
  unitControl?: ReactNode;
  hasChoices: boolean;
  serverRuntime?: ServerRuntimeProps;
  packageSettings?: { value: RepositoryPackage; onSave: (value: RepositoryPackage) => string | null };
  children: (section: string) => ReactNode;
}): ReactElement {
  const pages = !owner ? repositoryPages : owner.kind === "react-client" && hasChoices ? [project, decisions]
    : owner.kind === "package" ? [project, dependencies] : serverRuntime ? serverPages : [project];
  const includeTests = owner?.kind !== "unmanaged";
  const [category, setCategory] = useState<string>(initialCategory);
  const [runtimeTarget, setRuntimeTarget] = useState<RuntimeTarget | null>(null);
  const [settingsTrigger, setSettingsTrigger] = useState<HTMLButtonElement | null>(null);
  const restoreFocus = useRef<HTMLButtonElement | null>(null);
  const architecture = serverRuntime?.application.server?.architecture;
  const activeRuntimeTarget = runtimeTarget && architecture?.[runtimeTarget.kind] && !disabled && category === "runtime" ? runtimeTarget : null;
  const packageSection = packageSettings && (category === "project" || category === "dependencies") ? category : null;
  const clientChoices = owner?.kind === "react-client" && hasChoices && category === "decisions";
  const settingsOpen = Boolean((packageSection || clientChoices) && settingsTrigger && !disabled);
  const detailOpen = activeRuntimeTarget !== null || settingsOpen;
  useLayoutEffect(() => {
    if (!detailOpen && restoreFocus.current) {
      restoreFocus.current.focus({ preventScroll: true });
      restoreFocus.current = null;
    }
  }, [detailOpen]);
  const closeRuntime = (): void => {
    restoreFocus.current = runtimeTarget?.trigger ?? null;
    setRuntimeTarget(null);
  };
  const closeSettings = (): void => {
    restoreFocus.current = settingsTrigger;
    setSettingsTrigger(null);
  };
  const toggleSettings = (trigger: HTMLButtonElement): void => {
    if (settingsTrigger) closeSettings();
    else setSettingsTrigger(trigger);
  };
  const selected = (includeTests && category === "tests") || pages.some(({ id }) => id === category) ? category : "project";
  return <div className={styles["configuration-panels"]} data-detail-open={detailOpen} data-repository-workspace="true">
    <div className={styles["configuration-shell"]} data-testid="configuration-shell">
      <PanelHeading icon={<SlidersHorizontal size={18} />} className={styles["configuration-panel-heading"]} title="Configuration">{saveStatus}</PanelHeading>
      {scopeControl}
      <fieldset className={styles["configuration-body"]} disabled={disabled}>
        {selected !== "tests" && selected !== "runtime" && selected !== "api-operations" && unitControl}
        <ConfigurationTabs pages={pages} includeTests={includeTests} value={selected} onChange={(id) => {
          setRuntimeTarget(null);
          setSettingsTrigger(null);
          setCategory(id);
        }}>
          {(id) => {
            if (id === "runtime" && serverRuntime) return <ServerRuntimeOptions {...serverRuntime} target={activeRuntimeTarget}
              onOpen={(target) => {
                if (target.kind === activeRuntimeTarget?.kind) closeRuntime();
                else setRuntimeTarget(target);
              }} onClose={closeRuntime} />;
            if (packageSection && packageSettings) return <>
              {packageSection === "project" && children(id)}
              <PackageOverview section={packageSection} value={packageSettings.value} open={settingsOpen} onConfigure={toggleSettings} />
            </>;
            if (clientChoices) return <ConfigurationItem label="Client decisions" identity={decisions.identity}
              summary={owner.root} open={settingsOpen} onConfigure={toggleSettings}
              actions={<EducationHelp label="About client decisions" title="Client decisions" summary={decisions.description}>
                <p>Decisions set how the architecture is organized. A choice can apply to the entire application or to a selected feature. Disabled choices show which requirements must be met first.</p>
              </EducationHelp>} />;
            return children(id);
          }}
        </ConfigurationTabs>
      </fieldset>
    </div>
    {packageSettings && packageSection && settingsOpen && <ConfigurationDetail
      title={`${packageSections[packageSection].label} settings`} context={packageSettings.value.name}
      identity={packageSections[packageSection].identity} onClose={closeSettings}>
      <div className={styles.detailContent}><RepositoryPackageEditor section={packageSection} {...packageSettings} /></div>
    </ConfigurationDetail>}
    {clientChoices && settingsOpen && <ConfigurationDetail title="Client decision settings"
      context={owner.id} identity={decisions.identity} onClose={closeSettings}>
      <div className={styles.detailContent}>{children("decisions")}</div>
    </ConfigurationDetail>}
    {serverRuntime && activeRuntimeTarget && <ServerRuntimeDetails {...serverRuntime} target={activeRuntimeTarget} onClose={closeRuntime} />}
  </div>;
}

function PackageOverview({ section, value, open, onConfigure }: {
  section: keyof typeof packageSections;
  value: RepositoryPackage;
  open: boolean;
  onConfigure: (trigger: HTMLButtonElement) => void;
}): ReactElement {
  const { label, identity, summary, guide } = packageSections[section];
  const state = section === "project"
    ? value.contract ? `${packageResponsibilities[value.contract.kind].label} · ${value.contract.distribution === "source" ? "Private source" : "Built package"}` : "Responsibility required"
    : `${value.capabilities.length} ${value.capabilities.length === 1 ? "runtime" : "runtimes"} · ${value.policy.allowedDependencies === null ? "Any dependency" : `${value.policy.allowedDependencies.length} allowed`}`;
  return <ConfigurationItem label={label} identity={identity} summary={state} open={open} onConfigure={onConfigure}
    actions={<EducationHelp label={`About ${label.toLowerCase()}`} title={label} summary={summary}><p>{guide}</p></EducationHelp>} />;
}
