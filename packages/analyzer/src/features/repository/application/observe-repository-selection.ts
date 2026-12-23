import type { ObserveRepositorySelectionPort } from "#src/features/repository/application/ports/out/types/observe-repository-selection-port.js";
import { evaluatePathSelection } from "#src/features/repository/domain/path-selection.js";
import type { RepositorySelection, RepositorySelectionOptions } from "#src/features/repository/domain/path-selection.types.js";

/** Establish the configured discovery policy for one captured repository generation. */
export function observeRepositorySelectionWith(observe: ObserveRepositorySelectionPort, root: string, options: RepositorySelectionOptions = {}): RepositorySelection {
  const facts = observe(root, { ...options, respectGitignore: options.respectGitignore !== false });
  const required = new Set((options.requiredPaths ?? []).map((file) => facts.normalize(file)));
  const requiredAncestors = new Set<string>();
  for (const file of required) {
    const parts = file.split("/");
    while (parts.length > 1) {
      parts.pop();
      requiredAncestors.add(parts.join("/"));
    }
  }
  const decide = (relativePath: string, input: { directory?: boolean; required?: boolean; ignores?: readonly string[] } = {}) => {
    const observation = facts.lookup(relativePath, input.directory);
    const decision = evaluatePathSelection(observation, facts.summary.status, {
      required: input.required === true || required.has(observation.path),
      configuredIgnored: facts.configuredIgnore(observation.path, input.ignores ?? options.ignores ?? []),
    });
    return { observation, decision };
  };
  return { ...facts.summary, summary: facts.summary, trackedPaths: facts.trackedPaths,
    classify(relativePath, input) { return decide(relativePath, input).decision; },
    mayTraverse(relativePath) {
      const { observation, decision } = decide(relativePath, { directory: true });
      if (decision.reason === "technical-boundary") return false;
      return decision.visible || requiredAncestors.has(observation.path) || (decision.reason === "gitignore" && observation.traversed);
    },
  };
}
