import type { ProviderContext, ProviderOutput, WorkspaceInventory, WorkspaceProject, WorkspaceRecord, WorkspaceScope } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { LintGroups, PreviousLint } from "#src/features/analysis/composition/incremental-lint.types.js";
import type { runWorkspaceTypeLocality } from "#src/features/analysis/composition/workspace-type-locality.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import type { ArchitectureInput, ReferenceArchitecture, ResolvedRepositoryApplication, providerCompatibilityIssue } from "#src/features/architecture/index.js";
import type { deriveApplicationTestingRoots } from "#src/features/configuration/index.js";
import type { SemanticPortTypes } from "#src/features/repository/typescript.js";
import type { createWorkspaceResolver } from "#src/features/repository/workspace.js";

export type LocalReferences = NonNullable<Parameters<typeof runWorkspaceTypeLocality>[0]>["localReferences"];

export interface ClientAnalysis extends Pick<ProviderOutput, "diagnostics" | "errors"> {
  lintGroups?: LintGroups;
  execution: (Omit<WorkspaceRecord, "owner"> & { owner: Owner })[];
}
export type ClientInput = Omit<ProviderContext, "projects" | "graph" | "toolchain" | "inventory" | "command" | "analysisScope"> & {
  inventory: Pick<WorkspaceInventory, "files"> & Partial<WorkspaceInventory>;
  command?: ProviderContext["command"];
  analysisScope?: WorkspaceScope;
  projects?: WorkspaceProject[];
  ownerWorkspaceIds?: string[];
  clientPart?: string;
  collectLintGroups?: boolean;
  previousLint?: PreviousLint;
  localReferences?: LocalReferences;
  toolchain?: Parameters<typeof providerCompatibilityIssue>[0];
};
type Testing = Parameters<typeof deriveApplicationTestingRoots>[1] & {
  filePatterns: string[]; externalPatterns: string[]; supportPatterns: string[];
};
interface Tooling {
  paths?: { packages?: string; tsconfig?: string };
  alias: string;
  ignores?: string[];
  testing: Testing;
  typescript: { manifest: string[]; projects?: readonly string[] };
  typeLocality?: { ignoredPrefixes?: string[] };
  tools: { eslint: { enabled: boolean }; typecheck?: { projects?: readonly string[] } };
  rules: Record<string, unknown>;
}
export interface ProjectedClientConfig extends Pick<Tooling, "alias" | "typescript" | "testing" | "tools" | "rules"> {
  respectGitignore?: boolean;
  root: string;
  repositoryRoot: string;
  architecture: ArchitectureInput | null;
  paths: { source: string; features: string | null; packages: string | null; tests: string | null; tsconfig: string | null };
  ignores: string[];
  typeLocality: { ignoredPrefixes: string[] };
  packagePolicy: { enabled: false; defaultLayout: "flat"; packages: Record<string, never> };
  ownerRoot: string;
  ownerRootRelative: string;
  owner: ResolvedRepositoryApplication["owner"];
}
export type ScopedConfig = Omit<ProjectedClientConfig, "testing"> & {
  applications: null;
  testing: ProjectedClientConfig["testing"] & { packages: null };
  semanticPortTypes?: SemanticPortTypes;
  moduleResolutionProjects?: { path: string; fileNames: string[] }[];
};


type StageEvidence = { paths: string[]; coverage: string; status?: ExecutionRecord["status"];
  markerAudit?: { paths: string[]; coverage: string }; starterAudit?: { paths: string[]; coverage: string } };
export type Evidence = Record<string, StageEvidence>;
export type Reference = ReferenceArchitecture & { applicationId: string };
export interface ClientNativeState { portReferences?: Reference[]; workspaceResolver?: ReturnType<typeof createWorkspaceResolver> }
