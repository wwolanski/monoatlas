export type ArchitectureRequirement = string | readonly string[];
export type ArchitectureLayer = "domain" | "application" | "infrastructure" | "ui" | "composition";
export type ArchitectureScope = "repository" | "feature";
export type ArchitectureRecordScope = ArchitectureScope | "feature-template";
export type ArchitectureRecordSource = "feature" | "configuration" | "blueprint";
export type ArchitectureNodeKind = "directory" | "file";
export type ArchitectureNodePresence = "required" | "optional" | "illustrative";
export type ArchitectureCoverage = "enforced" | "guidance";

export interface SemanticIdentity {
  readonly icon: string;
  readonly color: string;
}

export interface ArchitectureNodeContribution {
  readonly path: string;
  readonly kind?: ArchitectureNodeKind;
  readonly role: string;
  readonly module?: string;
  readonly description: string;
  readonly open?: boolean;
  readonly allowFiles?: boolean;
  readonly presence?: ArchitectureNodePresence;
  readonly coverage?: ArchitectureCoverage;
  readonly rules?: readonly string[];
  readonly requires?: ArchitectureRequirement;
}

export interface ArchitectureFlowDefinition {
  readonly id: string;
  readonly from: string;
  readonly via?: string;
  readonly to: string;
  readonly kind: "dependency" | "event";
  readonly description: string;
  readonly requires?: ArchitectureRequirement;
}

export interface ArchitectureDecisionOption {
  readonly label: string;
  readonly description: string;
  readonly identity: SemanticIdentity;
  readonly nodes: readonly ArchitectureNodeContribution[];
  readonly affects?: readonly string[];
  readonly requires?: ArchitectureRequirement;
  readonly requiresLayers?: readonly ArchitectureLayer[];
  readonly policies?: readonly string[];
  readonly flows?: readonly ArchitectureFlowDefinition[];
}

export interface ArchitectureDecisionDefinition {
  readonly label: string;
  readonly description: string;
  readonly scope: ArchitectureScope;
  readonly requires?: ArchitectureRequirement;
  readonly default: string;
  readonly options: Readonly<Record<string, ArchitectureDecisionOption>>;
  readonly module: string;
  readonly affects: readonly string[];
  readonly identity: SemanticIdentity;
  readonly policies?: readonly string[];
}

export interface ArchitectureExtensionDefinition {
  readonly label: string;
  readonly scope: ArchitectureScope;
  readonly description: string;
  readonly default: boolean;
  readonly nodes: readonly ArchitectureNodeContribution[];
  readonly requiresLayers?: readonly ArchitectureLayer[];
  readonly module: string;
  readonly identity: SemanticIdentity;
  readonly policies?: readonly string[];
  readonly requires?: ArchitectureRequirement;
}

export interface ArchitectureModuleDefinition {
  readonly label: string;
  readonly description: string;
  readonly scope: ArchitectureScope;
  readonly extension?: string;
  readonly identity: SemanticIdentity;
}

export interface ArchitectureBlueprintDefinition {
  readonly label: string;
  readonly description: string;
  readonly decisions: Readonly<Record<string, string>>;
  readonly extensions: Readonly<Record<string, boolean>>;
  readonly featureOverrides: readonly string[];
  readonly extensionOverrides: readonly string[];
  readonly policies: readonly string[];
}

export interface ArchitecturePolicyCheckDefinition {
  readonly kind: "structure" | "imports" | "review";
  readonly rules: readonly string[];
  readonly description: string;
}

export interface ArchitecturePolicyDefinition {
  readonly label: string;
  readonly description: string;
  readonly modules: readonly string[];
  readonly checks: readonly ArchitecturePolicyCheckDefinition[];
}

export interface ArchitectureDecisionCatalog {
  readonly version: 2;
  readonly blueprints: Readonly<Record<string, ArchitectureBlueprintDefinition>>;
  readonly decisions: Readonly<Record<string, ArchitectureDecisionDefinition>>;
  readonly extensions: Readonly<Record<string, ArchitectureExtensionDefinition>>;
  readonly modules: Readonly<Record<string, ArchitectureModuleDefinition>>;
  readonly policies: Readonly<Record<string, ArchitecturePolicyDefinition>>;
}

export interface ArchitectureSelections {
  readonly blueprint?: string;
  readonly decisions: Readonly<Record<string, string>>;
  readonly extensions: Readonly<Record<string, boolean>>;
}

export interface ArchitectureFeatureSelections {
  readonly decisions?: Readonly<Record<string, string>>;
  readonly extensions?: Readonly<Record<string, boolean>>;
}

export type ArchitectureLayerPaths = Readonly<Record<ArchitectureLayer, string>>;

export interface DecisionArchitectureInput {
  readonly profile?: "feature-layered";
  readonly version?: 2;
  readonly blueprint?: string;
  readonly layers?: Partial<Record<ArchitectureLayer, string>>;
  readonly decisions?: Readonly<Record<string, string>>;
  readonly extensions?: Readonly<Record<string, boolean>>;
  readonly features?: Readonly<Record<string, ArchitectureFeatureSelections>>;
}

interface LegacyArchitectureFields {
  readonly profile?: "feature-layered";
  readonly layers?: Partial<Record<ArchitectureLayer, string>>;
  readonly apiStyle?: "flat" | "read-write" | "dto";
  readonly uiStyle?: "flat" | "split";
  readonly httpClient?: "shared" | "feature";
}

export type LegacyArchitectureInput =
  | (LegacyArchitectureFields & { readonly version: 1 })
  | (LegacyArchitectureFields & { readonly version?: undefined; readonly apiStyle: "flat" | "read-write" | "dto" })
  | (LegacyArchitectureFields & { readonly version?: undefined; readonly uiStyle: "flat" | "split" })
  | (LegacyArchitectureFields & { readonly version?: undefined; readonly httpClient: "shared" | "feature" });

export type ArchitectureInput = DecisionArchitectureInput | LegacyArchitectureInput;

export interface NormalizedDecisionArchitecture {
  readonly profile: "feature-layered";
  readonly version: 2;
  readonly blueprint: string;
  readonly layers: ArchitectureLayerPaths;
  readonly decisions: Readonly<Record<string, string>>;
  readonly extensions: Readonly<Record<string, boolean>>;
  readonly features: Readonly<Record<string, Required<ArchitectureFeatureSelections>>>;
}

export interface NormalizedLegacyArchitecture {
  readonly profile: "feature-layered";
  readonly version: 1;
  readonly apiStyle: "flat" | "read-write" | "dto";
  readonly uiStyle: "flat" | "split";
  readonly httpClient: "shared" | "feature";
  readonly layers: ArchitectureLayerPaths;
}

export type NormalizedArchitecture = NormalizedDecisionArchitecture | NormalizedLegacyArchitecture;

export interface ArchitectureDecisionRecord {
  readonly id: string;
  readonly value: string;
  readonly scope: ArchitectureRecordScope;
  readonly owner: string;
  readonly source: ArchitectureRecordSource;
  readonly active: boolean;
  readonly module: string;
  readonly affectedModules: string[];
}

export interface ArchitectureExtensionRecord {
  readonly id: string;
  readonly enabled: boolean;
  readonly scope: ArchitectureRecordScope;
  readonly owner: string;
  readonly source: ArchitectureRecordSource;
  readonly module: string;
  readonly requested: boolean;
  readonly blockedBy: string[];
}

export type ArchitectureOrigin =
  | { readonly kind: "blueprint"; readonly id: string; readonly value?: string | boolean; readonly scope?: string; readonly owner?: string; readonly source?: string }
  | ({ readonly kind: "extension"; readonly value?: string | boolean } & ArchitectureExtensionRecord)
  | ({ readonly kind: "decision" } & ArchitectureDecisionRecord);

export interface ArchitectureReferenceNode {
  readonly path: string;
  readonly kind: ArchitectureNodeKind;
  readonly role: string;
  readonly module?: string;
  readonly description: string;
  readonly open: boolean;
  readonly allowFiles?: boolean;
  readonly required: boolean;
  readonly presence?: ArchitectureNodePresence;
  readonly rules: string[];
  readonly coverage: ArchitectureCoverage;
  readonly provenance?: ArchitectureOrigin[];
  readonly policyIds?: string[];
  readonly template?: boolean;
}

export interface DecisionArchitectureReferenceNode extends ArchitectureReferenceNode {
  readonly allowFiles: boolean;
  readonly presence: ArchitectureNodePresence;
  readonly provenance: ArchitectureOrigin[];
  readonly policyIds: string[];
}

export interface ArchitectureModuleRecord extends ArchitectureModuleDefinition {
  readonly id: string;
  readonly enabled: boolean;
  readonly owner: string;
  readonly decisions: string[];
  readonly affectedBy: string[];
  readonly requires: string[];
  readonly paths: string[];
}

export interface ArchitecturePolicyBinding extends ArchitecturePolicyDefinition {
  readonly id: string;
  readonly modules: string[];
  readonly origins: ArchitectureOrigin[];
}

export interface ArchitectureFlow {
  readonly id: string;
  readonly from: string;
  readonly via?: string;
  readonly to: string;
  readonly kind: "dependency" | "event";
  readonly description: string;
  readonly origins: ArchitectureOrigin[];
}

export interface ArchitectureNodeInspection {
  readonly rules: string[];
  readonly reviews: { readonly id: string; readonly label: string; readonly description: string }[];
  readonly decisions: ArchitectureDecisionRecord[];
  readonly flows: ArchitectureFlow[];
  /** Declared policy relationships; this field does not indicate execution. */
  readonly policies: ArchitecturePolicyBinding[];
}

export interface ArchitectureOptionReason {
  readonly code: "repository-scope" | "override-not-allowed" | "extension-required" | "invalid-composition";
  readonly message: string;
}

export interface ArchitectureChoiceOption<T> {
  readonly value: T;
  readonly label?: string;
  readonly description?: string;
  readonly available: boolean;
  readonly requires: readonly string[];
  readonly affects?: readonly string[];
  readonly reasons: readonly ArchitectureOptionReason[];
}

export interface ArchitectureOptions {
  readonly apiVersion: "repoatlas.architecture-options/v1";
  readonly scope: ArchitectureScope;
  readonly owner: string;
  readonly decisions: readonly {
    readonly id: string; readonly label: string; readonly description: string;
    readonly module: string; readonly scope: ArchitectureScope;
    readonly current: ArchitectureDecisionRecord;
    readonly affects: readonly string[];
    readonly options: readonly ArchitectureChoiceOption<string>[];
  }[];
  readonly extensions: readonly {
    readonly id: string; readonly label: string; readonly description: string;
    readonly module: string; readonly current: ArchitectureExtensionRecord;
    readonly options: readonly ArchitectureChoiceOption<boolean>[];
  }[];
}

export type ControlStatus = "not-run" | "disabled" | "excepted" | "ignored" | "unavailable" |
  "provider-disabled" | "command-excluded" | "failed" | "violations" | "passed" | "unknown" | "review";

export interface ControlExecutor {
  readonly provider: string; readonly integration: string; readonly rule: string;
  readonly file?: string;
}

export interface ExecutionEvidence {
  readonly apiVersion: "repoatlas.execution/v1";
  readonly records: readonly {
    readonly executor: ControlExecutor;
    readonly status: "completed" | "failed";
    readonly scope: { readonly kind: "paths" | "repository" | "projects"; readonly paths: readonly string[]; readonly coverage: "observed" | "unknown"; readonly description: string };
    readonly error?: string;
  }[];
}

export interface ControlCoverage {
  readonly apiVersion: "repoatlas.control-coverage/v1";
  readonly scope: { readonly kind: "repository" | "path"; readonly path?: string };
  readonly analysis: { readonly status: "recorded" | "not-run" };
  readonly rules: readonly {
    readonly ruleId: string; readonly capability: string | null; readonly certainty: string | null;
    readonly configuration: { readonly enabled: boolean | null; readonly severity: string | null; readonly exceptions: readonly string[]; readonly excepted: boolean | null };
    readonly status: ControlStatus;
    readonly executors: readonly { readonly executor: ControlExecutor; readonly availability: "available" | "unavailable" | "unknown";
      readonly provider: { readonly enabled?: boolean; readonly selected?: boolean }; readonly status: ControlStatus;
      readonly evidence: ExecutionEvidence["records"]; readonly error?: string }[];
    readonly findings: readonly { readonly ruleId: string; readonly location?: { readonly file?: string } }[];
  }[];
  readonly reviews: readonly { readonly id: string; readonly label: string; readonly description: string; readonly status: "review" }[];
}

export function getArchitectureOptions(reference: DecisionReferenceArchitecture, node: ArchitectureReferenceNode | null, options?: { featureName?: string }): ArchitectureOptions;
export function getControlCoverage(options?: {
  rules?: readonly string[]; reviews?: ArchitectureNodeInspection["reviews"]; path?: string | null;
  definitions?: readonly { readonly code: string; readonly capability?: string | null; readonly certainty?: string;
    readonly defaultSeverity?: string; readonly executors: readonly ControlExecutor[] }[];
  controls?: Readonly<Record<string, { readonly enabled: boolean; readonly severity?: string | null; readonly exceptions?: readonly string[] }>> | null;
  exceptedRules?: readonly string[]; ignored?: boolean; ignoredRules?: readonly string[]; availableExecutors?: readonly ControlExecutor[] | null;
  providerStates?: Readonly<Record<string, { readonly enabled?: boolean; readonly selected?: boolean }>>;
  execution?: ExecutionEvidence | null; diagnostics?: ControlCoverage["rules"][number]["findings"];
}): ControlCoverage;

export type ArchitecturePathResolution =
  | { readonly kind: "declared"; readonly node: ArchitectureReferenceNode }
  | { readonly kind: "within-boundary"; readonly node: ArchitectureReferenceNode }
  | { readonly kind: "unrecognized"; readonly node: null };

export interface DecisionReferenceArchitecture {
  readonly profile: "feature-layered";
  readonly version: 2;
  readonly architecture: NormalizedDecisionArchitecture;
  readonly nodes: DecisionArchitectureReferenceNode[];
  readonly decisionRecord: ArchitectureDecisionRecord[];
  readonly extensionRecord: ArchitectureExtensionRecord[];
  readonly moduleRecord: ArchitectureModuleRecord[];
  readonly policyBindings: ArchitecturePolicyBinding[];
  readonly flows: ArchitectureFlow[];
}

export interface LegacyReferenceArchitecture {
  readonly profile: "feature-layered";
  readonly version: 1;
  readonly architecture: NormalizedLegacyArchitecture;
  readonly nodes: ArchitectureReferenceNode[];
}

export type ReferenceArchitecture = DecisionReferenceArchitecture | LegacyReferenceArchitecture;

export interface ReferenceArchitecturePaths {
  readonly source?: string;
  readonly features?: string | null;
  readonly packages?: string | null;
  readonly tests?: string | null;
}

export interface ReferenceArchitectureOptions<TArchitecture extends ArchitectureInput | NormalizedArchitecture> {
  readonly architecture?: TArchitecture;
  readonly paths?: ReferenceArchitecturePaths;
  readonly featureName?: string;
}

export function createReferenceArchitecture(): DecisionReferenceArchitecture;
export function createReferenceArchitecture(options: ReferenceArchitectureOptions<DecisionArchitectureInput>): DecisionReferenceArchitecture;
export function createReferenceArchitecture(options: ReferenceArchitectureOptions<LegacyArchitectureInput>): LegacyReferenceArchitecture;
export function createReferenceArchitecture(options: ReferenceArchitectureOptions<NormalizedArchitecture>): ReferenceArchitecture;

export function normalizeArchitecture(value?: ArchitectureInput | null): NormalizedArchitecture | null;

export function setArchitectureExtension<T extends ArchitectureSelections>(
  choices: T,
  id: string,
  enabled: boolean,
): Omit<T, "decisions" | "extensions"> & Pick<ArchitectureSelections, "decisions" | "extensions">;

export function validateArchitectureCatalog(
  catalog: ArchitectureDecisionCatalog,
  options?: { readonly ruleIds?: readonly string[] },
): { readonly extensionOrder: readonly string[] };

export interface ArchitectureJsonSchema {
  readonly $schema?: string;
  readonly title?: string;
  readonly type?: string;
  readonly [keyword: string]: unknown;
}

export const architectureDecisionCatalog: ArchitectureDecisionCatalog;
export const architectureConfigSchema: ArchitectureJsonSchema;
export function getNodeInspection(
  node: ArchitectureReferenceNode,
  decisions?: readonly ArchitectureDecisionRecord[],
  policies?: readonly ArchitecturePolicyBinding[],
  flows?: readonly ArchitectureFlow[],
): ArchitectureNodeInspection;
export function resolveArchitecturePath(
  reference: DecisionReferenceArchitecture,
  path: string,
  kind?: ArchitectureNodeKind | "unknown",
): ArchitecturePathResolution;
