import type { RepositoryToolingConfig } from "#src/features/architecture/domain/repository-model.types.js";

export interface ValidatedTooling extends RepositoryToolingConfig {
  paths: Record<string, string | null>;
  tools: { output: { format: string }; typecheck: { projects: string[] }; knip: { config: string | null; directory: string | null } };
  ignores: readonly string[];
  typescript: { projects: string[]; lintProject: string | null; manifest: readonly string[]; defaultProjectFiles: readonly string[] };
  typeLocality: { ignoredPrefixes: readonly string[] };
  testing: {
    filePatterns: readonly string[];
    externalPatterns: readonly string[];
    supportPatterns: readonly string[];
    roots: readonly { path: string }[];
    packages?: readonly { path: string; source: string; tests: string }[];
  };
  rules: Record<string, boolean | { exceptions?: readonly string[] }>;
}
