import { resolveTestingSystem } from "@repoatlas/analyzer/architecture";
import { useMemo, type ReactElement } from "react";

import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { RepositoryModelReference, TestingOwnerReference, TestingSystemDeclaration } from "@repoatlas/analyzer/architecture";

export function TestingPlacement({ reference, system, owner }: {
  reference: RepositoryModelReference; system: TestingSystemDeclaration; owner: TestingOwnerReference;
}): ReactElement {
  const resolved = useMemo(() => resolveTestingSystem(reference, system), [reference, system]);
  const scope = resolved.owners.find((entry) => entry.owner === owner)!;
  const repositoryRoot = resolved.owners.find((entry) => entry.owner === "repository")?.testRoot ?? "tests";
  const relativeRoots = system.owners.find((entry) => entry.owner === owner)!.sourceRoots;
  return <section className={styles.section} aria-label="Test placement">
    <h3>Test placement</h3>
    {scope.sourceRoots.length > 0 && <div>
      <p>Tests for one responsibility mirror its source directory.</p>
      {scope.sourceRoots.map((path, index) => <div key={path}><code>{path}</code> → <code>{relativeRoots[index] === "." ? scope.testRoot : `${scope.testRoot}/${relativeRoots[index]}`}</code></div>)}
    </div>}
    <p><code>{scope.testRoot}/integration</code> holds integration tests spanning multiple responsibilities of this owner. <code>{scope.testRoot}/e2e</code> holds its public flows.</p>
    <p>Scenarios spanning owners use <code>{repositoryRoot}/integration</code> or <code>{repositoryRoot}/e2e</code>. An integration or E2E suite running inside a non-root workspace can use its own test root when it is the only matching suite for that file and level.</p>
    <p>Put shared fixtures in <code>{scope.testRoot}/fixtures</code> and helpers in <code>{scope.testRoot}/support</code>. Local fixtures and helpers may also sit beside the mirrored test. Configure file patterns for mocks and test support under Repository settings → Tests.</p>
  </section>;
}
