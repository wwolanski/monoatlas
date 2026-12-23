import type { PathVisibilityFacts, RepositorySelectionOptions, RepositorySelectionSummary } from "#src/features/repository/domain/path-selection.types.js";

/** Captured facts from one repository observation. Lookups have no filesystem or Git effects. */
export interface RepositorySelectionFacts {
  summary: RepositorySelectionSummary;
  trackedPaths: readonly string[];
  normalize(relativePath: string): string;
  lookup(relativePath: string, directory?: boolean): PathVisibilityFacts;
  configuredIgnore(relativePath: string, patterns: readonly string[]): boolean;
}

export type ObserveRepositorySelectionPort = (root: string, options: RepositorySelectionOptions) => RepositorySelectionFacts;
