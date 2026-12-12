import { AppWindow, ArrowLeft, ChevronRight, CircleDot, CodeXml, Folder, FolderTree, GitFork, Package, ScanSearch, Settings2, ShieldCheck } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import type { RepositoryEditorActions } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";
import { declareTestingScope } from "@explorer/features/seed-design/domain/repository-testing-system.js";
import styles from "@explorer/features/seed-design/ui/components/repository/repository-tests.module.css";
import { TestingPlacement } from "@explorer/features/seed-design/ui/components/repository/testing-placement.js";
import { TestingPolicies } from "@explorer/features/seed-design/ui/components/repository/testing-policies.js";
import { TestingScopeDialog } from "@explorer/features/seed-design/ui/components/repository/testing-scope-dialog.js";
import { TestingSuites } from "@explorer/features/seed-design/ui/components/repository/testing-suites.js";
import { PackageTestingSettings, TestingTooling } from "@explorer/features/seed-design/ui/components/repository/testing-tooling.js";

import type { RepositoryModelConfig, RepositoryModelReference, TestingOwnerReference } from "@monoatlas/analyzer/architecture";

const pages = {
  placement: { title: "File placement", description: "Source mirrors, integration and E2E", icon: FolderTree },
  discovery: { title: "Discovery settings", description: "File patterns, fixtures and mocks", icon: ScanSearch },
  policies: { title: "Test policies", description: "Gates, requirements and exceptions", icon: ShieldCheck },
  application: { title: "Application settings", description: "Application test configuration", icon: Settings2 },
  package: { title: "Package settings", description: "Vitest environment and coverage", icon: Settings2 },
};
type TestPage = keyof typeof pages;
const scopeStates = { managed: "Managed", unmanaged: "Unmanaged", "no-executable": "No executable tests" };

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
  const Icon = pkg ? Package : app ? AppWindow : kind === "technical" ? CodeXml : GitFork;
  const ownerKind = pkg ? "Package" : app ? (app.profile.id === "node-server" ? "Server application" : "React application") : kind === "technical" ? "Technical workspace" : "Repository";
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
      back.current?.closest('[role="tabpanel"]')?.scrollTo(0, 0);
      back.current?.focus({ preventScroll: true });
    } else if (previous.current) {
      navigation.current?.querySelector<HTMLButtonElement>(`[data-page="${previous.current}"]`)?.focus();
      previous.current = null;
    }
  }, [active]);

  if (active) return <div className={styles.page}>
    <button ref={back} type="button" className={styles.back} onClick={() => setPage(null)}><ArrowLeft size={14} />Back to tests</button>
    <h3 className={styles.pageTitle}>{pages[active].title}</h3>
    {active === "placement" && system && <TestingPlacement reference={reference} system={system} owner={owner} />}
    {active === "discovery" && <TestingTooling config={config} onEdit={onEdit} />}
    {active === "policies" && <TestingPolicies config={config} onEdit={onEdit} />}
    {active === "application" && children}
    {active === "package" && pkg && <PackageTestingSettings config={config} packagePath={root} onEdit={onEdit} />}
  </div>;

  return <div className={styles.overview}>
    <section aria-label="Test scope" className={styles.scope}>
      <div className={styles.identity}>
        <span className={styles.scopeIcon}><Icon size={20} strokeWidth={1.7} /></span>
        <div className={styles.owner}><span>{ownerKind}</span><h3>{id ?? "Repository tests"}</h3></div>
        {scope && <TestingScopeDialog scope={scope} onEdit={onEdit} />}
      </div>
      {scope ? <dl className={styles.facts}>
        <div><dt>Management</dt><dd data-state={scope.management}><CircleDot size={13} />{scopeStates[scope.management]}</dd></div>
        <div><dt>Test root</dt><dd><Folder size={13} /><code>{testPath}</code></dd></div>
      </dl> : <div className={styles.unconfigured}>
        <p>{system ? "Declare this scope to add repository-wide suites." : "Create a testing system to manage suites and their files."}</p>
        <button type="button" onClick={() => onEdit((current) => declareTestingScope(current, owner))}>{system ? "Declare repository test scope" : "Configure testing system"}</button>
      </div>}
    </section>
    {scope && <TestingSuites config={config} owner={owner} onEdit={onEdit} />}
    {available.length > 0 && <section aria-label="Test settings" className={styles.settings}>
      <h3>Settings</h3>
      <div ref={navigation} className={styles.nav}>{available.map((key) => {
        const { title, description, icon: PageIcon } = pages[key];
        return <button data-page={key} key={key} type="button" aria-label={title} onClick={() => setPage(key)}>
          <PageIcon size={17} strokeWidth={1.7} /><span><strong>{title}</strong><small>{key === "application" && app ? (app.profile.id === "node-server" ? "Node.js test file selection" : "Vitest and React test settings") : description}</small></span><ChevronRight size={15} />
        </button>;
      })}</div>
    </section>}
  </div>;
}
