/** Per-run cache supplied to repository observations. */
export interface ResolverContext {
  cache<T>(name: string, initialize: () => T): T;
}

/** A TypeScript project selected for module resolution. */
export interface Project {
  path: string;
  workspaceId?: string;
  options?: { readonly outDir?: string; readonly declarationDir?: string };
  fileNames?: readonly string[];
}

/** Inputs that let repository analysis resolve source modules consistently. */
export interface Settings {
  root?: string;
  repositoryRoot?: string;
  resolverContext?: ResolverContext;
  moduleResolutionProjects?: readonly (string | Project)[] | null;
  publicEntrypoints?: readonly string[];
  paths?: { source?: string; features?: string | null; packages?: string | null };
  alias?: unknown;
}
