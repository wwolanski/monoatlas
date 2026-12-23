import type { ArchitectureInput, PortableScope, ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import type { createResolverContext } from "#src/features/repository/resolver.js";

export interface StateSettings {
  root?: string;
  respectGitignore?: boolean;
  alias?: string;
  resolverContext?: ReturnType<typeof createResolverContext>;
  paths?: ReferenceArchitecturePaths;
  architecture?: ArchitectureInput;
  portableScopes?: readonly PortableScope[];
}
