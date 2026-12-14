/** Input contract used to generate repository scaffold files. */
export interface SeedScaffoldLayout {
  source: string;
  frontendRoot: string;
  features: string | null | undefined;
  packages: string | null | undefined;
  tests: string | null | undefined;
  testRoots: { path: string; ownership: "external" | "mirrored" }[];
  knipDirectory: string | null;
  typeRoots: string[];
  types: string[];
  primaryTsconfig: string;
  usesFallbackTsconfig: boolean;
  frontendProjects: string[];
  typescriptProjects: string[];
  typescriptManifest: string[];
  workspacePatterns: readonly string[];
  workspaceDirectories: string[];
  unmanagedScopes: string[];
  packagePolicy?: {
    enabled?: boolean;
    packages?: Record<string, {
      enabled?: boolean;
      layout?: string;
      sourceEntrypoints?: readonly string[];
      facade?: { explicitExports?: boolean; stableNames?: boolean; directEntries?: boolean };
      layers?: Partial<Record<"domain" | "application" | "infrastructure" | "ui" | "composition", string>>;
      features?: Record<string, { publicEntries?: readonly string[] }>;
    }>;
  };
  excludedKnipWorkspaces?: readonly string[];
}
