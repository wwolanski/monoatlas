import type { SourceLintInput } from "#src/features/analysis/domain/source-lint.types.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";
import { matchesSourceLintFile, sourceLintApplications } from "#src/features/architecture/inspection.js";

interface File {
  path: string;
  workspaceId: string;
  toolingConfig?: boolean;
  testOnly?: boolean;
}

/** Only inventory-owned production files can enter native source work. */
export function sourceLintInputs(model: RepositoryModel, files: readonly File[], directories?: readonly string[]): SourceLintInput {
  const policies = sourceLintApplications(model, directories);
  const byOwner = Map.groupBy(policies, policy => policy.workspaceId);
  const byFile: Record<string, number[]> = {};
  const applications = policies.map(({ id, ruleId, parameters, controls }) => ({ id, ruleId, parameters, controls }));
  const indexes = new Map(policies.map((policy, index) => [policy, index]));
  for (const file of files) {
    if (file.testOnly || file.toolingConfig) continue;
    const contains = (root: string) => root === "." || root === file.path || file.path.startsWith(root + "/");
    const selected = byOwner.get(file.workspaceId)?.filter(({ ruleId, target }) =>
      matchesSourceLintFile(ruleId, file.path) && target.paths.some(contains) && !target.excludedPaths?.some(contains));
    if (selected?.length) byFile[file.path] = selected.map(policy => indexes.get(policy)!);
  }
  return { applications, byFile };
}
