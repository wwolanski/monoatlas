import { ArrowLeft, ChevronRight, CircleDot, Folder, FolderTree, ScanSearch, Settings2, ShieldCheck } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { Entity } from "@web/shared/ui/components/entity.js";

import type { RepositoryEditorActions } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { declareTestingScope } from "@web/features/seed-design/domain/repository-testing-system.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-tests.module.css";
import { TestingPlacement } from "@web/features/seed-design/ui/components/repository/testing-placement.js";
import { TestingPolicies } from "@web/features/seed-design/ui/components/repository/testing-policies.js";
import { TestingScopeDialog } from "@web/features/seed-design/ui/components/repository/testing-scope-dialog.js";
import { TestingSuites } from "@web/features/seed-design/ui/components/repository/testing-suites.js";
import { PackageTestingSettings, TestingTooling } from "@web/features/seed-design/ui/components/repository/testing-tooling.js";

import type { RepositoryModelConfig, RepositoryModelReference, TestingOwnerReference } from "@monoatlas/analyzer/architecture";

const pages = {
  placement: { title: "File placement", description: "See where each test file belongs", icon: FolderTree },
  discovery: { title: "Discovery settings", description: "Find tests, fixtures and mocks", icon: ScanSearch },
  policies: { title: "Test policies", description: "Decide which checks must pass", icon: ShieldCheck },
  application: { title: "Application settings", description: "Application test configuration", icon: Settings2 },
  package: { title: "Package settings", description: "Vitest environment and coverage", icon: Settings2 },
};
type TestPage = keyof typeof pages;
const scopeStates = { managed: "Managed", unmanaged: "Unmanaged", "no-executable": "No executable tests" };

function scopeDescription(management: string, suiteCount: number): string {
  if (management === "managed") return "MonoAtlas checks test placement here. Configure suites below to define which files run together.";
  if (management === "no-executable") return "This workspace has no runnable tests. Change its scope to Unmanaged before adding a suite.";
  return suiteCount ? "Suites are defined. Edit the scope and select Managed to check file placement."
    : "Start by adding a suite. Then select Managed in the scope settings to check file placement.";
}

export function RepositoryTests({ config, reference, owner, onEdit, children }: {
  config: RepositoryModelConfig; reference: RepositoryModelReference; owner: TestingOwnerReference; onEdit: RepositoryEditorActions["edit"]; children?: ReactNode;
}): ReactElement {
  const [page, setPage] = useState<TestPage | null>(null);
  const navigation = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previous = useRef<TestPage | null>(null);
  const system = config.testingSystem;
  const scope = system?.owners.find((entry) => entry.owner === owner);
  const [kind, id] = owner.split(":");
  const pkg = kind === "package" ? config.packages[id] : undefined;
  const app = kind === "application" ? config.applications[id] : undefined;
  const workspaceId = pkg?.workspaceId ?? app?.workspaceId ?? config.technical?.[id]?.workspaceId;
  const root = workspaceId ? config.workspaces[workspaceId].root : ".";
  const testPath = [root, scope?.testRoot].filter((part) => part && part !== ".").join("/") || ".";
  const suites = system?.suites.filter((suite) => suite.owner === owner) ?? [];
  const [problem, setProblem] = useState<string | null>(null);
  const ownerKind = pkg ? "Package" : app ? (app.profile.id === "node-server" ? "Node server" : "React client") : kind === "technical" ? "Technical workspace" : "Repository";
  const available: TestPage[] = [];
  if (scope) available.push("placement");
  if (owner === "repository") {
    available.push("discovery");
    if (system) available.push("policies");
  }
  if (children) available.push("application");
  if (pkg) available.push("package");
  const active = page && available.includes(page) ? page : null;
  useLayoutEffect(() => {
    if (active) {
      previous.current = active;
      back.current?.closest('[data-settings-scroll], [role="tabpanel"]')?.scrollTo?.(0, 0);
      back.current?.focus({ preventScroll: true });
    } else if (previous.current) {
      navigation.current?.querySelector<HTMLButtonElement>(`[data-page="${previous.current}"]`)?.focus();
      previous.current = null;
    }
  }, [active]);

  const PageIcon = active && pages[active].icon;
  if (active && PageIcon) return <div className={styles.page} onKeyDown={(event) => {
    if (event.key === "Escape" && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) {
      event.stopPropagation();
      setPage(null);
    }
  }}>
    <button ref={back} type="button" className={styles.back} onClick={() => setPage(null)}><ArrowLeft size={14} />Back to tests</button>
    <h3 className={styles.pageTitle}><PageIcon size={19} />{pages[active].title}</h3>
    {active === "placement" && system && <TestingPlacement reference={reference} system={system} owner={owner} />}
    {active === "discovery" && <TestingTooling config={config} onEdit={onEdit} />}
    {active === "policies" && <TestingPolicies config={config} onEdit={onEdit} />}
    {active === "application" && children}
    {active === "package" && pkg && <PackageTestingSettings config={config} packagePath={root} onEdit={onEdit} />}
  </div>;

  return <div className={styles.overview}>
    <section aria-label="Test scope" className={styles.scope}>
      <div className={styles.identity}>
        <Entity kind={app?.profile.id ?? (pkg ? "package" : kind)} size={35} />
        <div className={styles.owner}><span>{ownerKind}</span><h3>{id ?? "Repository tests"}</h3></div>
        {scope && <TestingScopeDialog scope={scope} root={root} suiteCount={suites.length} onEdit={onEdit} />}
      </div>
      {scope ? <div className={styles.facts}>
        <strong data-state={scope.management}><CircleDot size={13} />{scopeStates[scope.management]}</strong>
        <p>{scopeDescription(scope.management, suites.length)}</p>
        <span><Folder size={14} />Test folder <code>{testPath}</code></span>
      </div> : <div className={styles.unconfigured}>
        <p>{system ? "Add a shared test folder for scenarios that involve multiple workspaces." : "Set up folders and groups of tests for each workspace. You can then choose how they run."}</p>
        <button type="button" onClick={() => setProblem(onEdit((current) => declareTestingScope(current, owner)))}>{system ? "Declare repository test scope" : "Configure testing system"}</button>
      </div>}
    </section>
    {problem && <p role="alert" className={styles.error}>{problem}</p>}
    {scope && scope.management !== "no-executable" && <TestingSuites config={config} owner={owner} onEdit={onEdit} />}
    {available.length > 0 && <section aria-label="Test settings" className={styles.settings}>
      <h3>Test settings</h3>
      <div ref={navigation} className={styles.nav}>{available.map((key) => {
        const { title, description, icon: PageIcon } = pages[key];
        return <button data-page={key} key={key} type="button" aria-label={title} onClick={() => setPage(key)}>
          <PageIcon size={17} strokeWidth={1.7} /><span><strong>{title}</strong><small>{key === "application" && app ? (app.profile.id === "node-server" ? "Choose files for Node.js tests" : "Set up Vitest for this React app") : description}</small></span><ChevronRight size={15} />
        </button>;
      })}</div>
    </section>}
  </div>;
}
