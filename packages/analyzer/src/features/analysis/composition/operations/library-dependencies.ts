import path from "node:path";

import { checkLibraryDependencyRequirements } from "#src/features/analysis/infrastructure/checks/library-dependencies.js";
import type { ArchitectureInput, NormalizedArchitecture, ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import type { createDiagnostic } from "#src/features/diagnostics/index.js";
import { libraryIntegrationManifestScopes } from "#src/features/repository/observations.js";

interface Config {
  root?: string;
  architecture?: ArchitectureInput | NormalizedArchitecture | null;
  paths?: ReferenceArchitecturePaths;
  rules?: object;
  ignores?: readonly string[];
  respectGitignore?: boolean;
}

/** Validate the dependency contract of every explicitly selected library integration. */
export function checkLibraryDependencies(config: Config = {}): ReturnType<typeof createDiagnostic>[] {
  const {
    root = process.cwd(),
    architecture = null,
    paths = {},
    rules = {},
    ignores = [],
    respectGitignore,
  } = config;
  if (!architecture) return [];

  const absoluteRoot = path.resolve(root);
  const scopes = () => libraryIntegrationManifestScopes({ root: absoluteRoot, architecture, paths, respectGitignore }).map(({ manifestPath, features, integration }) => ({
    manifestPath,
    label: features.length > 0
      ? `Active feature${features.length === 1 ? "" : "s"} ${features.map((name: string) => `"${name}"`).join(", ")}`
      : "The application package",
    integrations: [integration],
  }));
  return checkLibraryDependencyRequirements({ root: absoluteRoot, scopes, rules, ignores });
}
