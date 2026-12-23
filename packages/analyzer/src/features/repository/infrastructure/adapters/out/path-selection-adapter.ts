import type { ObserveRepositorySelectionPort } from "#src/features/repository/application/ports/out/types/observe-repository-selection-port.js";
import { observeRepositorySelectionFacts } from "#src/features/repository/infrastructure/observation/path-selection.js";

export const observeRepositorySelectionAdapter: ObserveRepositorySelectionPort = (root, options) => {
  const facts = observeRepositorySelectionFacts(root, options);
  return {
    summary: facts.summary,
    trackedPaths: [...facts.trackedPaths],
    normalize: (relativePath) => facts.normalize(relativePath),
    lookup: (relativePath, directory) => facts.lookup(relativePath, directory),
    configuredIgnore: (relativePath, patterns) => facts.configuredIgnore(relativePath, patterns),
  };
};
