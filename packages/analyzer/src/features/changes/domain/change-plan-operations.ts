import type { ChangeOperation, ExpandedOperation } from "#src/features/changes/domain/change-plan-operations.types.js";
/** Expand reviewed plan operations into the ordered transaction operations used by writers. */
export function expandOperations(plan: { operations: readonly ChangeOperation[] }): ExpandedOperation[] {
  const directories: ExpandedOperation[] = [];
  const writes: ExpandedOperation[] = [];
  const removals: ExpandedOperation[] = [];
  const configurations: ExpandedOperation[] = [];
  for (const op of plan.operations) {
    if (op.kind === "create-directory") directories.push({ kind: op.kind, path: op.path, before: null, after: null });
    else if (op.kind === "create-file") writes.push({ kind: op.kind, path: op.path, before: null, after: op.contents });
    else if (op.kind === "update-file") writes.push({ kind: op.kind, path: op.path, beforePath: op.path, after: op.contents, sourceFingerprint: op.sourceFingerprint });
    else if (op.kind === "move-file") {
      writes.push({ kind: "create-file", path: op.to!, before: null, after: op.contents, beforePath: op.path,
        sourceFingerprint: op.sourceFingerprint, moveSource: op.path });
      removals.push({ kind: "remove-file", path: op.path, beforePath: op.path, after: null, sourceFingerprint: op.sourceFingerprint });
    } else if (op.kind === "update-config") {
      const files = op.configurationFiles;
      if (Array.isArray(files) && files.length) {
        configurations.push(...files.map(({ path, sourceFingerprint }) => ({
          kind: "update-config" as const,
          path,
          logicalPath: op.path,
          sourceFingerprint,
        })));
      } else configurations.push({ kind: op.kind, path: op.path });
    }
  }
  directories.sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
  return [...directories, ...writes, ...removals, ...configurations];
}
