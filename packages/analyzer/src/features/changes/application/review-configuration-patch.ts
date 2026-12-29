import type { PlanningServices } from "#src/features/changes/application/planning-services.types.js";
import type { ChangeOperation } from "#src/features/changes/domain/change-plan-operations.types.js";

export function reviewConfigurationPatch(
  adapter: PlanningServices, root: string, operation: ChangeOperation,
  baseline: Parameters<PlanningServices["patchConfigurationFiles"]>[0], target: unknown,
  observe: (file: string) => ReturnType<PlanningServices["observeChangePath"]>,
  scope?: "testingSystem",
): void {
  const writes = adapter.patchConfigurationFiles(baseline, target, scope);
  adapter.assertSafeWriteTargets(root, writes.map(({ path }) => path), { allowMissingParents: true });
  const directories = new Set<string>();
  operation.configurationFiles = writes.map(({ path, expected, contents }) => {
    const current = observe(path);
    if (expected !== null) {
      const sourceFingerprint = adapter.contentFingerprint(expected);
      if (current.kind !== "file" || current.fingerprint !== sourceFingerprint) throw new Error(`${path}: configuration source changed during planning.`);
      return { path, sourceFingerprint, ...(contents === null ? { remove: true as const } : {}) };
    }
    if (current.kind !== "missing") throw new Error(`${path}: the new configuration fragment already exists.`);
    let parent = adapter.path.posix.dirname(path);
    for (;;) {
      const state = observe(parent);
      if (state.kind === "directory") break;
      if (state.kind !== "missing") throw new Error(`${parent}: expected a configuration directory.`);
      directories.add(parent);
      parent = adapter.path.posix.dirname(parent);
    }
    return { path, sourceFingerprint: null };
  });
  if (directories.size) operation.configurationDirectories = [...directories].sort();
}
