export type RepositorySelectionStatus = "git" | "filesystem" | "disabled" | "unavailable";

export interface PathSelectionRule {
  path: string;
  line: number;
  pattern: string;
}

export interface PathSelectionDecision {
  path: string;
  visible: boolean;
  tracked: boolean | null;
  reincludedBelow?: boolean;
  reason: "gitignore" | "configured-ignore" | "tracked" | "required-input" | "technical-boundary" | "visible" | "reincluded" | "disabled" | "unavailable";
  rule?: PathSelectionRule;
}

export interface RepositorySelectionOptions {
  respectGitignore?: boolean;
  ignores?: readonly string[];
  requiredPaths?: readonly string[];
  /** Repository-relative regular .gitignore files in a proposed filesystem state. */
  ruleOverrides?: Readonly<Record<string, string | null>>;
  /** Exact repository-relative queries. Observe only their ancestor rule files. */
  queryPaths?: readonly string[];
}

export interface RepositorySelectionSummary {
  status: RepositorySelectionStatus;
  scope?: "repository" | "paths";
  digest: string;
  membershipDigest: string;
  ruleFiles: string[];
  indexPaths: string[];
  limitations: string[];
  counts: { files: number; directories: number; excludedFiles: number; excludedDirectories: number;
    gitProcesses?: number; visitedDirectories?: number };
}

export interface RepositorySelection {
  classify(relativePath: string, options?: { directory?: boolean; required?: boolean; ignores?: readonly string[] }): PathSelectionDecision;
  mayTraverse(relativePath: string): boolean;
  readonly digest: string;
  readonly status: RepositorySelectionStatus;
  readonly ruleFiles: string[];
  readonly indexPaths: string[];
  readonly trackedPaths: readonly string[];
  readonly limitations: string[];
  readonly summary: RepositorySelectionSummary;
}

export interface PathVisibilityFacts {
  path: string;
  directory: boolean;
  tracked: boolean | null;
  trackedExact: boolean;
  reincludedBelow: boolean;
  traversed: boolean;
  observed: boolean;
  ignored: boolean;
  reincluded?: boolean;
  rule?: PathSelectionRule;
}
