import type { ArchitectureChoiceEdit, ArchitectureChoiceRecipient, ArchitectureChangeComparison, ArchitectureSeedEntry, ArchitectureContractTransition, AuthoredRepositoryConfig, AuthoredRepositoryConfigV4,
  RepositoryModelConfig, TestingSystemMigrationProposal } from "#src/features/architecture/index.js";
import type { ChangeOperation } from "#src/features/changes/domain/change-plan-operations.types.js";
import type { DomainArchitectureContractComparison } from "#src/features/changes/domain/decision-preview.types.js";

export interface ChangeIssue {
  code: string;
  message: string;
  path?: string;
  to?: string;
  expected?: string;
  actual?: string;
}
export interface ChangeTask extends ChangeIssue {
  application?: string;
  tests?: readonly { path: string; destination?: string }[];
  automatic: boolean;
  files?: readonly string[];
  destinations?: readonly string[];
  locations?: readonly { phase: string; responsibility: string | null; path: string; module?: string | null }[];
  relations?: ArchitectureContractTransition["tasks"][number]["relations"];
}
export interface ChangeWork {
  requiresWork?: boolean;
  operations: ChangeOperation[];
  tasks: ChangeTask[];
  blockers: ChangeIssue[];
}

export interface TestingAgentGuideRefresh {
  readonly path: string;
  readonly action: "not-present" | "appended" | "refreshed" | "current" | "blocked";
}
export interface PlanRequest {
  consumers?: readonly string[];
  kind: string;
  root?: string;
  feature?: string;
  packageId?: string;
  workspaceId?: string;
  name?: string;
  blueprint?: string;
  distribution?: string;
  examples?: boolean;
  scope?: { kind: string; applicationId?: string; packageId?: string; feature?: string };
  policy?: object;
  edit?: ArchitectureChoiceEdit;
  migrationChoice?: "preserve" | "recommended";
}
interface ChangePlanSelectionEvidence {
  digest: string;
  currentDigest: string;
  currentStatus: string;
  status: string;
  ruleFiles: string[];
  indexPaths: string[];
  limitations: string[];
  targets: {
    operation: string;
    path: string;
    automatic: boolean;
    existence: string;
    exists: boolean;
    required: boolean;
    decision: {
      visible: boolean;
      tracked: boolean | null;
      reason: string;
      rule?: { path: string; line: number; pattern: string };
    };
  }[];
}
export type ChangePlanSelectionObservation = ChangePlanSelectionEvidence;
interface GeneratedFile { path: string; contentFingerprint: string }
interface PackageCreation {
  apiVersion: string;
  packageId: string;
  workspaceId: string;
  name: string;
  root: string;
  blueprint: string;
  distribution: string;
  examples: boolean;
  consumers: readonly unknown[];
  generatedFiles: GeneratedFile[];
  generatedDirectories: string[];
  externalCreates: (GeneratedFile & { reasonCode: string })[];
  externalUpdates: (GeneratedFile & { reasonCode: string; sourceFingerprint: string; kind: string })[];
  configurationPaths: string[];
}

export interface ChangePlan extends ChangeWork {
  apiVersion: string;
  id: string;
  root: string;
  status: string;
  executable: boolean;
  choices: Pick<ArchitectureChangeComparison["choices"], "effective"> & Partial<ArchitectureChangeComparison["choices"]>;
  boundaries: ArchitectureChangeComparison["boundaries"];
  moduleBoundaries: ArchitectureChangeComparison["moduleBoundaries"];
  portTransition?: ArchitectureChangeComparison["portTransition"];
  comparison?: DomainArchitectureContractComparison;
  architectureReview?: Pick<ArchitectureChangeComparison<DomainArchitectureContractComparison>, "comparison" | "choices" | "boundaries" | "moduleBoundaries" | "stateChange" | "contractTransition" | "portTransition"> & {
    libraryIntegration?: ChangePlan["libraryIntegration"];
  };
  impact: { publicEntrypoints: readonly string[]; consumers: readonly string[]; imports: { path: string; specifier?: string | null; target?: string | null; automatic?: boolean }[]; analysis: string };
  limitations: { code?: string; path?: string | null; message?: string; reason?: string }[];
  scope: { path: string; kind: string; application?: string; feature?: string; packageId?: string; module?: string | null };
  change: PlanRequest;
  targetContract: AuthoredRepositoryConfig | AuthoredRepositoryConfigV4 | RepositoryModelConfig;
  preconditions: { path: string; kind: string; fingerprint?: string; code?: string }[];
  fingerprints: { configuration: string; catalog: string; files: string; selection?: string };
  selectionEvidence?: ChangePlanSelectionEvidence;
  policies: { controls: readonly unknown[]; requiresSeparateReview: boolean };
  monorepoChange?: { architectureChoice?: { editKeys: string[]; changed: ArchitectureChoiceRecipient[]; overridden: ArchitectureChoiceRecipient[] }; testingSystemMigration?: TestingSystemMigrationProposal; agentGuide?: TestingAgentGuideRefresh; apiVersion: string; kind: string;
    consumers: string[]; configurationPaths: string[][]; inspectionInputs?: { path: string; fingerprint: string }[]; moves?: { from: string; to: string }[] };
  repositoryRequirements?: readonly ArchitectureSeedEntry[];
  packageCreation?: PackageCreation;
  stateChange?: ArchitectureChangeComparison["stateChange"];
  contractTransition?: ArchitectureContractTransition;
  clientTesting?: { root: string };
  libraryIntegration?: LibraryIntegrationPlan;
}

export interface PackageDeclaration {
  field: string;
  range: string;
  malformed: boolean;
  unsupportedField?: boolean;
}

interface IntegrationStructure {
  nodeId: string;
  path: string | null;
  integration: string;
  presence: string;
}

interface PackageAction {
  name: string;
  action: "add" | "preserve" | "blocked";
  requiredBy: string[];
  declaration?: Pick<PackageDeclaration, "field" | "range">;
  declarations?: PackageDeclaration[];
}

export interface LibraryIntegrationPlan {
  apiVersion: string;
  before: string[];
  after: string[];
  transitions: { id: string; decision: string; value: string; before: boolean; after: boolean }[];
  requiredStructures: { before: IntegrationStructure[]; after: IntegrationStructure[] };
  manifests: { path: string; update: boolean; packages: PackageAction[] }[];
  existingRequirements: { path: string; name: string; declarations: PackageDeclaration[]; requiredBy: string[] }[];
  imports: { path: string; specifier: string; package: string; sourceKind?: string; ownerFeature: string | null; integration: string }[];
}

export type MonorepoPlan<Summary extends object> = ChangePlan & {
  monorepoChange: NonNullable<ChangePlan["monorepoChange"]> & Summary;
};
