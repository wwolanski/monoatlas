import { resolveRepositoryRoot } from "#src/features/repository/index.js";
import { writeFilesAtomically } from "#src/features/repository/observations.js";
import { getScaffoldFiles } from "#src/features/seed/composition/operations/scaffold.js";
import { prepareWorkspaceSync } from "#src/features/seed/infrastructure/workspace/sync-workspace.js";
import type { FileChange, Preserved } from "#src/features/seed/infrastructure/workspace/sync-workspace.types.js";

export function syncWorkspace(
  root = process.cwd(), { dryRun = false } = {},
): { root: string; dryRun: boolean; changes: FileChange[]; files: string[]; preserved: Preserved[]; baselineMissing: boolean } {
  const repositoryRoot = resolveRepositoryRoot(root);
  const { changes, writes, preserved, baselineMissing } = prepareWorkspaceSync(repositoryRoot, getScaffoldFiles);
  // All files are parsed and all edits prepared before the first write, including
  // dry-run. No scaffold, provider, extension, or package-script mutation occurs.
  if (!dryRun) {
    writeFilesAtomically(repositoryRoot, writes.map(({ name, contents, expected }) => ({
      path: `.monoatlas/${name}`,
      contents,
      expected,
    })));
  }
  return {
    root: repositoryRoot,
    dryRun,
    changes,
    files: writes.map(({ name }) => `.monoatlas/${name}`),
    preserved,
    baselineMissing,
  };
}
