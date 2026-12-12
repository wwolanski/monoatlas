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
    {roots.length > 0 && <div><h4>Match the source folders</h4>
      <ul className={styles.pathList}>{roots.map((root, index) => <PathRow key={root} icon={FolderTree} label={scope.sourceRoots[index]} path={root === "." ? scope.testRoot : `${scope.testRoot}/${root}`} />)}</ul>
      <p className={styles.note}>Repeat the source folder structure inside the test folder. For example, an orders module and its unit tests have matching subfolders.</p>
    </div>}
    {owner !== "repository" && <div><h4>Within this workspace</h4>
      <ul className={styles.pathList}>
        <PathRow icon={GitMerge} label="Integration between modules" path={`${scope.testRoot}/integration`} />
        <PathRow icon={Monitor} label="End-to-end flows" path={`${scope.testRoot}/e2e`} />
      </ul>
    </div>}
    <div><h4>{owner === "repository" ? "Repository scenarios" : "Across workspaces"}</h4>
      <ul className={styles.pathList}>
        <PathRow icon={GitMerge} label={owner === "repository" ? "Integration between modules or owners" : "Integration between workspaces"} path={`${repositoryRoot}/integration`} />
        <PathRow icon={Monitor} label="End-to-end flows" path={`${repositoryRoot}/e2e`} />
      </ul>
      <p className={styles.note}>For a flow that spans several workspaces, use the repository folder. To keep it with one app, select workspace placement in the only matching integration or end-to-end suite.</p>
    </div>
    <div><h4>Fixtures and helpers</h4>
      <ul className={styles.pathList}>
        <PathRow icon={Files} label="Shared fixtures" path={`${scope.testRoot}/fixtures`} />
        <PathRow icon={Wrench} label="Shared helpers" path={`${scope.testRoot}/support`} />
      </ul>
      <p className={styles.note}>Fixtures supply example data. Helpers reuse setup code. Keep them beside a single test or share them in these folders.</p>
    </div>
  </section>;
}
