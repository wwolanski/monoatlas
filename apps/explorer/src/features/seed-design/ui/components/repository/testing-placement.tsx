import { resolveTestingSystem } from "@monoatlas/analyzer/architecture";
import { Files, FolderTree, GitMerge, Monitor, Wrench } from "lucide-react";
import { useMemo, type ReactElement } from "react";

import styles from "@explorer/features/seed-design/ui/components/repository/repository-tests.module.css";

import type { RepositoryModelReference, TestingOwnerReference, TestingSystemDeclaration } from "@monoatlas/analyzer/architecture";
import type { LucideIcon } from "lucide-react";

function PathRow({ icon: Icon, label, path }: { icon: LucideIcon; label: string; path: string }): ReactElement {
  return <li><Icon aria-hidden="true" size={15} /><span>{label}</span><code>{path}</code></li>;
}

export function TestingPlacement({ reference, system, owner }: {
  reference: RepositoryModelReference; system: TestingSystemDeclaration; owner: TestingOwnerReference;
}): ReactElement {
  const resolved = useMemo(() => resolveTestingSystem(reference, system), [reference, system]);
  const scope = resolved.owners.find((entry) => entry.owner === owner)!;
  const repositoryRoot = resolved.owners.find((entry) => entry.owner === "repository")?.testRoot ?? "tests";
  const roots = system.owners.find((entry) => entry.owner === owner)!.sourceRoots;
  return <section className={styles.placement} aria-label="Test placement">
    {roots.length > 0 && <div><h4>Source mirrors</h4>
      <ul className={styles.pathList}>{roots.map((root, index) => <PathRow key={root} icon={FolderTree} label={scope.sourceRoots[index]} path={root === "." ? scope.testRoot : `${scope.testRoot}/${root}`} />)}</ul>
      <p className={styles.note}>Keep tests for one responsibility in its mirrored directory.</p>
    </div>}
    {owner !== "repository" && <div><h4>Within this workspace</h4>
      <ul className={styles.pathList}>
        <PathRow icon={GitMerge} label="Integration across responsibilities" path={`${scope.testRoot}/integration`} />
        <PathRow icon={Monitor} label="End-to-end flows" path={`${scope.testRoot}/e2e`} />
      </ul>
    </div>}
    <div><h4>{owner === "repository" ? "Repository scenarios" : "Across workspaces"}</h4>
      <ul className={styles.pathList}>
        <PathRow icon={GitMerge} label={owner === "repository" ? "Integration across responsibilities or owners" : "Cross-owner integration"} path={`${repositoryRoot}/integration`} />
        <PathRow icon={Monitor} label="End-to-end flows" path={`${repositoryRoot}/e2e`} />
      </ul>
      <p className={styles.note}>A cross-owner test can use its suite’s workspace when exactly one suite selects the file, matches its level and enables workspace placement.</p>
    </div>
    <div><h4>Fixtures and helpers</h4>
      <ul className={styles.pathList}>
        <PathRow icon={Files} label="Shared fixtures" path={`${scope.testRoot}/fixtures`} />
        <PathRow icon={Wrench} label="Shared helpers" path={`${scope.testRoot}/support`} />
      </ul>
      <p className={styles.note}>Local fixtures and helpers can sit alongside a mirrored test. Configure mock patterns in the repository’s Discovery settings.</p>
    </div>
  </section>;
}
