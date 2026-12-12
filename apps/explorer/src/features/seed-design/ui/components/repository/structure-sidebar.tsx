import { ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { packageResponsibilities, packageSettings as packageTitles, serverSettings } from "@explorer/shared/ui/architecture/model/workspace-presentation.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";
import { HelpButton } from "@explorer/shared/ui/components/help-button.js";

import { ConfigurationDetail } from "@explorer/features/seed-design/ui/components/configuration/configuration-detail.js";
import { ConfigurationItem } from "@explorer/features/seed-design/ui/components/configuration/configuration-item.js";
import layout from "@explorer/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import type { ConfigurationProps } from "@explorer/features/seed-design/ui/components/configuration/configuration-panel.types.js";
import { ConfigurationShell } from "@explorer/features/seed-design/ui/components/configuration/configuration-shell.js";
import styles from "@explorer/features/seed-design/ui/components/configuration/learn.module.css";
import { PackageOverview, RepositoryPackageEditor } from "@explorer/features/seed-design/ui/components/repository/repository-package-editor.js";
import { RepositoryUnitDetail, RepositoryUnitsEditor } from "@explorer/features/seed-design/ui/components/repository/repository-units-editor.js";
import { ServerRuntimeDetails, ServerRuntimeOptions } from "@explorer/features/seed-design/ui/components/repository/server-runtime-options.js";
import type { RuntimeTarget, ServerRuntimeProps } from "@explorer/features/seed-design/ui/components/repository/server-runtime-options.types.js";
import workspaceStyles from "@explorer/features/seed-design/ui/components/repository/structure-workspace.module.css";

import type { WorkspaceOwner } from "@explorer/shared/ui/architecture/model/workspace-owner.types.js";
import type { RepositoryPackage } from "@monoatlas/analyzer/architecture";

export function StructureSidebar({ children }: { children: ReactNode }): ReactElement {
  return <div className={workspaceStyles.sidebar}>{children}</div>;
}

const titles = {
  project: "Workspace settings", seed: "Seed settings", tests: "Testing", decisions: "Client decisions", packageArchitecture: "Package architecture",
  ...packageTitles, operations: serverSettings.operations,
};
type Page = keyof typeof titles;
type Panel = { page: Page } | { page: "runtime"; target: RuntimeTarget } | { page: "module"; id: string };

export function OwnerConfiguration({ initialCategory, scopeControl, saveStatus, owner, disabled, unitControl, hasChoices, serverRuntime, packageSettings, onSelect, configurationTarget, children }: {
  initialCategory: "project" | "seed";
  configurationTarget?: ConfigurationProps["configurationTarget"];
  scopeControl: ReactNode;
  saveStatus: ReactNode;
  owner?: WorkspaceOwner;
  disabled: boolean;
  unitControl?: ReactNode;
  hasChoices: boolean;
  serverRuntime?: ServerRuntimeProps & Required<Pick<ServerRuntimeProps, "config">>;
  packageSettings?: { value: RepositoryPackage; onSave: (value: RepositoryPackage) => string | null };
  onSelect: (path: string) => void;
  children: (section: string) => ReactNode;
}): ReactElement {
  const [panel, setPanel] = useState<Panel | null>(initialCategory === "seed" ? { page: "seed" } : null);
  const controls = useRef<HTMLFieldSetElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const previous = useRef(panel);
  const [request, setRequest] = useState<ConfigurationProps["configurationTarget"]>(null);
  if (configurationTarget && request !== configurationTarget) {
    setRequest(configurationTarget);
    const id = configurationTarget.decisionId;
    if (serverRuntime && (id === "fastify" || id === "schedule" || id === "workers")) setPanel({ page: "runtime", target: { kind: id } });
    if ((serverRuntime && id === "operations") || (packageSettings && (id === "contract" || id === "dependencies"))) setPanel({ page: id });
  }
  useLayoutEffect(() => {
    if (request) trigger.current = controls.current?.querySelector<HTMLButtonElement>(`[data-setting="${request.decisionId}"]`) ?? null;
  }, [request]);
  const active = disabled ? null : panel;
  const close = () => setPanel(null);
  const open = (next: Panel, button: HTMLButtonElement) => {
    trigger.current = button;
    setPanel(next);
  };
  const select = (page: Page, button: HTMLButtonElement) => {
    if (active?.page === page) close();
    else open({ page }, button);
  };
  useLayoutEffect(() => {
    if (!active && previous.current) {
      const fallback = controls.current?.querySelector<HTMLButtonElement>('[data-setting="seed"], [data-setting="project"]');
      (trigger.current?.isConnected ? trigger.current : fallback)?.focus();
    }
    previous.current = active;
  }, [active]);
  const unit = serverRuntime && active?.page === "module" && serverRuntime.application.units.find(({ id }) => id === active.id);
  if (active?.page === "module" && !unit) close();
  const context = owner ? (packageSettings?.value.name ?? owner.id) : "Whole repository";
  const operations = Object.values(serverRuntime?.config.system?.operations ?? {}).filter((item) => item.owner === owner?.id);
  const detail = () => {
    if (!active) return null;
    if (active.page === "runtime") return serverRuntime && <ServerRuntimeDetails key={active.target.kind}
      {...serverRuntime} target={active.target} onClose={close} />;
    if (active.page === "module") return serverRuntime && unit && <ConfigurationDetail title={unit.id}
      context={context + " · Module"} mark={<Entity kind="module" size={35} />} onClose={close}>
      <div className={layout.detailContent} key={unit.id}>
        <RepositoryUnitDetail {...serverRuntime} unitId={unit.id} />
      </div>
    </ConfigurationDetail>;
    const { page } = active;
    return <ConfigurationDetail key={page} title={titles[page]} context={context}
      mark={<Entity kind={page === "decisions" ? "decision" : page} size={35} />} onClose={close}>
      <div className={layout.detailContent} data-settings-scroll="">
        {packageSettings && (page === "contract" || page === "dependencies")
          ? <RepositoryPackageEditor key={JSON.stringify(packageSettings.value)} section={page === "contract" ? "project" : page} {...packageSettings} />
          : children(page === "operations" ? "api-operations" : page === "packageArchitecture" ? "decisions" : page)}
      </div>
    </ConfigurationDetail>;
  };

  return <ConfigurationShell status={saveStatus} scope={scopeControl} disabled={disabled} controls={controls}
    shortcuts={!owner ? ["seed", "tests"] : owner.kind === "unmanaged" ? ["project"] : undefined}
    selected={active?.page} onSelect={select} onDismiss={close} detail={detail()}>
    {!owner && children("project")}
    {owner?.kind === "react-client" && <>
      {unitControl}
      {hasChoices && <ConfigurationItem id="decision" label="Client decisions" hint="Change the choices available at this location."
        summary={owner.root} open={active?.page === "decisions"} onConfigure={(button) => select("decisions", button)} />}
    </>}
    {serverRuntime && <>
      <ServerRuntimeOptions {...serverRuntime} target={active?.page === "runtime" ? active.target : null}
        onOpen={(target) => {
          if (active?.page === "runtime" && target.kind === active.target.kind) close();
          else open({ page: "runtime", target }, target.trigger);
        }} onClose={close} />
      <button type="button" className={styles.category} data-setting="operations" aria-expanded={active?.page === "operations"}
        onClick={(event) => select("operations", event.currentTarget)}>
        <Entity kind="operations" />API operations<small>{operations.length}</small><ChevronRight size={15} />
      </button>
      <RepositoryUnitsEditor {...serverRuntime} unitId={null} selectedPath={unit ? unit.path : undefined}
        onSelect={(path, button) => {
          const selected = serverRuntime.application.units.find((item) => item.path === path);
          if (!selected || !button) return;
          if (unit && unit.id === selected.id) close();
          else {
            open({ page: "module", id: selected.id }, button);
            onSelect(path);
          }
        }} />
    </>}
    {packageSettings && <>
      <h2><Entity kind="decision" size={23} />Decisions
        <HelpButton label="About package decisions" heading="Package decisions">The contract defines what other workspaces can import. Runtimes and dependencies limit where the package runs and what it can import itself.</HelpButton>
      </h2>
      <ConfigurationItem id="contract" label={titles.contract} hint="Choose what the package shares and how consumers receive it."
        summary={packageSettings.value.contract ? packageResponsibilities[packageSettings.value.contract.kind].label + " · " +
          (packageSettings.value.contract.distribution === "source" ? "Private source" : "Built package") : "Choose a responsibility"}
        open={active?.page === "contract"} onConfigure={(button) => select("contract", button)} />
      <ConfigurationItem id="dependencies" label={titles.dependencies} hint="Choose where this code can run and which npm packages it may import."
        summary={packageSettings.value.policy.allowedDependencies === null ? "Any dependency" :
          packageSettings.value.policy.allowedDependencies.length + (packageSettings.value.policy.allowedDependencies.length === 1 ? " dependency allowed" : " dependencies allowed")}
        open={active?.page === "dependencies"} onConfigure={(button) => select("dependencies", button)} />
      {hasChoices && <ConfigurationItem id="packageArchitecture" label={titles.packageArchitecture} hint="Configure package architecture choices and preview their available options."
        summary={packageSettings.value.policy.features ? "Feature-first" : packageSettings.value.policy.portsAndAdapters ? `Ports and adapters · ${packageSettings.value.policy.portsAndAdaptersLayout ?? "flat"}` : packageSettings.value.policy.layout}
        open={active?.page === "packageArchitecture"} onConfigure={(button) => select("packageArchitecture", button)} />}
      <PackageOverview value={packageSettings.value} />
    </>}
  </ConfigurationShell>;
}
