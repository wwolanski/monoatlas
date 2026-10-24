export type ArchitectureRequirement = string | readonly string[];
export type ArchitectureLayer = "domain" | "application" | "infrastructure" | "ui" | "composition";
export type ArchitectureScope = "repository" | "feature";
export type ArchitectureRecordScope = ArchitectureScope | "feature-template";
export type ArchitectureRecordSource = "feature" | "configuration" | "blueprint" | "preset";
export type ArchitectureNodeKind = "directory" | "file";
export type ArchitectureNodePresence = "required" | "optional" | "illustrative";
export type ArchitectureFileRequirement = "exact" | "feature-entrypoint" | "application-entrypoint";
export type ArchitectureCoverage = "enforced" | "guidance";
export type ArchitectureContentKind = "structural" | "base" | "starter" | "example";
export type ArchitectureSeedSelection = "area" | "file";

export interface ArchitectureStatePolicy {
  readonly version: 1;
  readonly module: string;
  readonly responsibility: "store" | "selector" | "action" | "binding" | "runtime" | "workflow";
  readonly engine: string;
  readonly binding?: "direct" | "hooks";
  readonly writes?: "actions" | "direct";
  readonly subscriptions?: "selected" | "atomic";
  /** Integration availability; neither status proves arbitrary consumer behavior. */
  readonly status: "contract-only" | "runtime";
}

export interface SemanticIdentity {
  readonly icon: string;
  readonly color: string;
}

export interface ArchitectureNodeContribution {
  readonly uiRole?: "components" | "hooks" | "model";
  readonly stateRole?: ArchitectureStatePolicy["responsibility"];
  readonly nodeId: string;
  readonly owner: "repository" | "feature";
  readonly contentKind: ArchitectureContentKind;
  readonly exampleSet?: string;
  /** Explicit seed customization; absent for architecture-controlled boundaries. */
  readonly seedSelection?: ArchitectureSeedSelection;
  readonly templateId?: string;
  readonly templateVersion?: number;
  readonly path: string;
  readonly kind?: ArchitectureNodeKind;
  readonly role: string;
  readonly module?: string;
  readonly description: string;
  /** Educational explanation authored in core, separate from stateRole. */
  readonly responsibility?: string;
  readonly open?: boolean;
  readonly allowFiles?: boolean;
  readonly presence?: ArchitectureNodePresence;
  readonly requirement?: ArchitectureFileRequirement;
  readonly coverage?: ArchitectureCoverage;
  readonly rules?: readonly string[];
  readonly inheritRules?: boolean;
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
  readonly requiresNodes?: readonly string[];
  readonly requiresDecisions?: Readonly<Record<string, readonly string[]>>;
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
  readonly state?: { readonly engineDecision: string; readonly bindingDecision?: string; readonly accessDecision?: string; readonly subscriptionDecision?: string };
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

export interface ArchitectureConfigurationCategory {
  readonly label: string;
  readonly description: string;
  readonly identity: SemanticIdentity;
  readonly modules: readonly string[];
  readonly starterAreas: readonly string[];
}

export interface ArchitectureDecisionCatalog {
  readonly stateEngines: Readonly<Record<string, { readonly label: string; readonly status: ArchitectureStatePolicy["status"]; readonly rawWrites: readonly string[] }>>;
  readonly stateApis: readonly { readonly package: string; readonly engine: string; readonly kind: "definition" | "binding" | "lifecycle" | "remote"; readonly names?: readonly string[] }[];
  readonly version: 3;
  readonly configurationCategories: Readonly<Record<string, ArchitectureConfigurationCategory>>;
  readonly blueprints: Readonly<Record<string, ArchitectureBlueprintDefinition>>;
  readonly decisions: Readonly<Record<string, ArchitectureDecisionDefinition>>;
  readonly extensions: Readonly<Record<string, ArchitectureExtensionDefinition>>;
  readonly modules: Readonly<Record<string, ArchitectureModuleDefinition>>;
  readonly sharedNodes: Readonly<Record<string, ArchitectureNodeContribution>>;
  readonly policies: Readonly<Record<string, ArchitecturePolicyDefinition>>;
  readonly presets: Readonly<Record<string, ArchitecturePresetDefinition>>;
  readonly generationDependencies?: readonly {
    readonly when: { readonly extension: string; readonly enabled: boolean; readonly decision: string; readonly value: string; readonly requiresDecisions?: Readonly<Record<string, readonly string[]>> };
    readonly requires: { readonly nodeId: string; readonly owner: ArchitectureScope };
    readonly message: string;
  }[];
  readonly examples: Readonly<Record<string, {
    readonly label: string;
    readonly description: string;
    readonly identity: SemanticIdentity;
    readonly owner: "feature";
    readonly integration?: string;
    readonly requires?: ArchitectureRequirement;
    readonly requiresDecisions?: Readonly<Record<string, readonly string[]>>;
    readonly nodes: readonly ArchitectureNodeContribution[];
    readonly publicExports?: readonly { readonly nodeId: string; readonly name: string; readonly targetNodeId: string }[];
  }>>;
}

export interface ArchitecturePresetDefinition {
  readonly module: string;
  readonly label: string;
  readonly scope: "feature";
  readonly version: number;
  readonly requires: ArchitectureRequirement;
  readonly options: Readonly<Record<string, {
    readonly label: string;
    readonly description: string;
    readonly decisions: Readonly<Record<string, string>>;
  }>>;
}

export interface ArchitecturePresetSelection {
  readonly preset: string;
  readonly version: number;
}

export interface ArchitecturePresetRecord extends ArchitecturePresetSelection {
  readonly module: string;
  readonly scope: "feature";
  readonly owner: string;
  readonly source: "feature";
  /** The preset baseline; explicit feature decisions may override these values. */
  readonly decisions: Readonly<Record<string, string>>;
  readonly status: "exact" | "modified";
  readonly deviations: readonly { readonly id: string; readonly presetValue: string; readonly value: string; readonly source: "feature" }[];
}

export interface ArchitectureSelections {
  readonly blueprint?: string;
  readonly decisions: Readonly<Record<string, string>>;
  readonly extensions: Readonly<Record<string, boolean>>;
}

export interface ArchitectureFeatureSelections {
  readonly decisions?: Readonly<Record<string, string>>;
  readonly extensions?: Readonly<Record<string, boolean>>;
  readonly presets?: Readonly<Record<string, ArchitecturePresetSelection>>;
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

export type ArchitectureInput = DecisionArchitectureInput;

export interface ExplicitArchitectureFeature {
  readonly decisions: Readonly<Record<string, string | null>>;
  readonly extensions: Readonly<Record<string, boolean>>;
  readonly presets: Readonly<Record<string, ArchitecturePresetSelection>>;
}

/** Complete persisted architecture; nullable decisions explicitly mark inactive choices. */
export interface ExplicitArchitecture {
  readonly profile: "feature-layered";
  readonly version: 2;
  readonly blueprint: string;
  readonly layers: Readonly<Record<ArchitectureLayer, string>>;
  readonly decisions: Readonly<Record<string, string | null>>;
  readonly extensions: Readonly<Record<string, boolean>>;
  readonly features: Readonly<Record<string, ExplicitArchitectureFeature>>;
}

export interface ExplicitArchitectureIssue {
  readonly field: string;
  readonly code: string;
  readonly message: string;
  readonly hint: string;
}

export interface ExplicitArchitectureOptions {
  readonly featureNames?: readonly string[];
}

export function materializeArchitecture(
  input: ArchitectureInput | ExplicitArchitecture | null,
  options?: ExplicitArchitectureOptions,
): ExplicitArchitecture | null;
export function validateExplicitArchitecture(
  value: unknown,
  options?: ExplicitArchitectureOptions,
): ExplicitArchitectureIssue[];

export interface NormalizedDecisionArchitecture {
  readonly profile: "feature-layered";
  readonly version: 2;
  readonly blueprint: string;
  readonly layers: ArchitectureLayerPaths;
  readonly decisions: Readonly<Record<string, string>>;
  readonly extensions: Readonly<Record<string, boolean>>;
  readonly features: Readonly<Record<string, ArchitectureFeatureSelections & Required<Pick<ArchitectureFeatureSelections, "decisions" | "extensions">>>>;
}

export type NormalizedArchitecture = NormalizedDecisionArchitecture;

export interface ArchitectureDecisionRecord {
  readonly id: string;
  readonly value: string;
  readonly scope: ArchitectureRecordScope;
  readonly owner: string;
  readonly source: ArchitectureRecordSource;
  readonly active: boolean;
  readonly module: string;
  readonly affectedModules: string[];
  readonly preset?: ArchitecturePresetSelection & { readonly module: string; readonly value: string };
  readonly deviation?: boolean;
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
  readonly uiRole?: "components" | "hooks" | "model";
  readonly stateRole?: ArchitectureStatePolicy["responsibility"];
  readonly statePolicy?: ArchitectureStatePolicy;
  readonly nodeId: string;
  readonly owner: string;
  readonly contentKind: ArchitectureContentKind;
  readonly exampleSet?: string;
  readonly seedSelection?: ArchitectureSeedSelection;
  readonly templateId?: string;
  readonly templateVersion?: number;
  readonly path: string;
  readonly kind: ArchitectureNodeKind;
  readonly role: string;
  readonly module?: string;
  readonly description: string;
  /** Educational explanation authored in core, separate from statePolicy. */
  readonly responsibility?: string;
  readonly open: boolean;
  readonly allowFiles?: boolean;
  readonly required: boolean;
  readonly presence?: ArchitectureNodePresence;
  readonly requirement?: ArchitectureFileRequirement;
  readonly rules: string[];
  /** False starts a separate check boundary instead of inheriting parent rules. */
  readonly inheritRules?: boolean;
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
  readonly presets: ArchitecturePresetRecord[];
  readonly flows: ArchitectureFlow[];
  /** Declared policy relationships; this field does not indicate execution. */
  readonly policies: ArchitecturePolicyBinding[];
}

export interface ArchitectureOptionReason {
  readonly code: "repository-scope" | "override-not-allowed" | "extension-required" | "invalid-composition" | "feature-required" | "supported-transition";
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
  readonly presets: readonly {
    readonly module: string; readonly label: string; readonly scope: "feature";
    readonly current: ArchitecturePresetRecord | null;
    readonly options: readonly (ArchitectureChoiceOption<string> & {
      readonly version: number; readonly decisions: Readonly<Record<string, string>>;
    })[];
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
  exceptedRules?: readonly string[]; ignored?: boolean; ignoredRules?: readonly string[]; availableExecutors?: readonly ControlExecutor[] | null; unknownExecutors?: readonly ControlExecutor[];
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
  readonly presetRecord: ArchitecturePresetRecord[];
  readonly moduleRecord: ArchitectureModuleRecord[];
  readonly policyBindings: ArchitecturePolicyBinding[];
  readonly flows: ArchitectureFlow[];
}

export type ReferenceArchitecture = DecisionReferenceArchitecture;

export interface ImportBoundaryEndpoint {
  readonly type: string;
  readonly owner: string;
  readonly publicApi?: boolean;
}

export interface ImportBoundaryPolicy {
  readonly id: string;
  readonly ruleId: string;
  readonly description: string;
  readonly from: readonly string[];
  readonly to: readonly string[];
  readonly owner?: "same-feature" | "other-feature";
  readonly dependencyKind?: "export";
  readonly profileOnly?: boolean;
  readonly fromPublicApi?: boolean;
}

export interface ImportBoundaryCatalog {
  readonly version: 1;
  readonly policies: readonly ImportBoundaryPolicy[];
}

export const importBoundaryPolicyCatalog: ImportBoundaryCatalog;
export function validateImportBoundaryCatalog(catalog?: ImportBoundaryCatalog): ImportBoundaryCatalog;
export function evaluateImportBoundaryPolicies(input: {
  readonly from: ImportBoundaryEndpoint;
  readonly to: ImportBoundaryEndpoint;
  readonly dependencyKind?: "import" | "export";
  readonly profile?: boolean;
}, options?: { readonly catalog?: ImportBoundaryCatalog }): readonly ImportBoundaryPolicy[];

export interface ArchitectureImportContext extends ImportBoundaryEndpoint {
  readonly statePolicy?: ArchitectureStatePolicy;
}

/** Serializable resolved architecture, independent of rule execution settings. */
export interface ArchitectureImportModel {
  readonly apiVersion: "repoatlas.import-model/v1";
  readonly enforcement: "not-evaluated";
  readonly policies: readonly ImportBoundaryPolicy[];
  readonly sources: readonly string[];
  readonly nodes: readonly {
    readonly path: string;
    readonly kind: ArchitectureNodeKind;
    readonly sourceContexts: readonly ArchitectureImportContext[];
    readonly targetContexts: readonly ArchitectureImportContext[];
  }[];
}

export type ArchitectureImportStatus = "allowed" | "forbidden" | "conditional" | "partial" | "unavailable";

export interface ArchitectureImportTarget {
  readonly path: string;
  readonly status: ArchitectureImportStatus;
  readonly ruleIds: readonly string[];
  readonly reasons: readonly string[];
}

export interface ArchitectureImportProjection {
  readonly apiVersion: "repoatlas.import-projection/v1";
  readonly sourcePath: string;
  readonly available: boolean;
  readonly targets: readonly ArchitectureImportTarget[];
  readonly limitations: readonly string[];
}

export function resolveArchitectureImportModel(options?: {
  readonly references?: readonly DecisionReferenceArchitecture[];
  readonly nodes?: readonly ArchitectureReferenceNode[];
}): ArchitectureImportModel;
export function getArchitectureImportProjection(model: ArchitectureImportModel, sourcePath: string): ArchitectureImportProjection;

export interface ArchitectureSeedEntry extends ArchitectureReferenceNode {
  readonly content?: string;
  readonly reason: {
    readonly code: string;
    readonly message: string;
  };
  readonly provenance: readonly ArchitectureOrigin[];
}

export interface ArchitectureSeedPlan {
  readonly apiVersion: "repoatlas.architecture-seed/v2";
  readonly entries: readonly ArchitectureSeedEntry[];
}

export interface SeedSelection {
  /** Neutral starter implementations; omission defaults to true. Examples are independent. */
  readonly starters?: boolean;
  readonly excluded: readonly { readonly nodeId: string; readonly owner: string }[];
  readonly examples: readonly { readonly id: string; readonly owner: string }[];
}

export interface SeedPaths {
  readonly source: string;
  readonly features: string;
  readonly packages: string | null;
  readonly tests: string;
}

/** Fixed environment identity; React is required in every supported repository. */
export type SeedRuntime = "react-vite";

export interface SeedRuntimeAdapter {
  readonly version: number; readonly label: string; readonly description: string;
  readonly engines: Readonly<Record<string, string>>;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
  readonly requiredNodes: readonly string[];
  readonly applicationEntrypoints: readonly string[];
  readonly reservedPathSegments: readonly string[];
  readonly reservedRoots: readonly string[];
  readonly roles: Readonly<Record<string, string>>; readonly review: readonly string[];
}
export const seedRuntimeCatalog: Readonly<Record<SeedRuntime, SeedRuntimeAdapter>>;

export interface SeedDesign {
  readonly runtime: SeedRuntime;
  readonly apiVersion: "repoatlas.seed-design/v1";
  readonly catalogFingerprint: string;
  readonly architecture: NormalizedDecisionArchitecture;
  readonly applications: Applications;
  /** Resolved projection; configure an application's root instead of editing these paths. */
  readonly paths: SeedPaths;
  readonly featureNames: readonly string[];
  readonly selection: SeedSelection;
}

export interface SeedProjectEntry extends ArchitectureSeedEntry {
  readonly technical: boolean;
  readonly contentFingerprint?: string;
}

export interface SeedProject {
  readonly apiVersion: "repoatlas.seed-project/v1";
  readonly design: SeedDesign;
  readonly architecture: NormalizedDecisionArchitecture;
  readonly entries: readonly SeedProjectEntry[];
  readonly references: readonly DecisionReferenceArchitecture[];
  readonly fingerprint: string;
}

export function getArchitectureSeedPlan(reference: ReferenceArchitecture, options?: {
  readonly includeRoots?: readonly ("packages" | "tests")[];
  readonly selection?: Partial<SeedSelection>;
}): ArchitectureSeedPlan;
export interface SeedDesignOptions {
  readonly runtime?: SeedRuntime;
  readonly architecture?: ArchitectureInput;
  readonly applications?: Applications;
  readonly paths?: { readonly packages?: string | null };
  readonly featureNames?: readonly string[];
  readonly selection?: Partial<SeedSelection>;
}
export function createSeedDesign(options?: SeedDesignOptions): SeedDesign;
export interface SeedPresetMetadata {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly description: string;
  readonly featureNames: readonly string[];
  readonly architecture: ArchitectureInput;
  readonly selection: Partial<SeedSelection>;
}
export function getSeedPresets(): SeedPresetMetadata[];
export function createSeedDesignFromPreset(id: string, overrides?: SeedDesignOptions): SeedDesign;
export function createSeedProject(design: SeedDesign): SeedProject;
export function getSeedCatalogFingerprint(): string;
export function normalizeSeedSelection(selection?: Partial<SeedSelection>): SeedSelection;
export function normalizeScaffolding(value?: { readonly version: 1; readonly selection?: Partial<SeedSelection>; readonly runtime?: SeedRuntime }): { readonly version: 1; readonly selection: SeedSelection; readonly runtime: SeedRuntime };

export interface ArchitectureChangeRequest {
  /** Unknown kinds are retained as non-automatic work in a plan. */
  readonly kind: "add-feature" | "organize-api" | "configure-library" | "configure-state" | "configure-tests" | (string & {});
  /** Required for feature changes; omit it for repository or application scope. */
  readonly feature?: string;
  /** State can have repository scope; testing targets an explicit application identity. */
  readonly scope?: { readonly kind: "repository" } | { readonly kind: "application"; readonly application: string };
  readonly testing?: ClientTestingOptions;
  /** A null entry removes the explicit selection and restores inheritance. */
  readonly decisions?: Readonly<Record<string, string | null>>;
  readonly extensions?: Readonly<Record<string, boolean | null>>;
  readonly presets?: Readonly<Record<string, { readonly preset: string; readonly version: number } | null>>;
  /** Explicit repository-relative destinations for an organize-api migration. */
  readonly moves?: readonly { readonly from: string; readonly to: string }[];
  readonly policy?: {
    readonly rules?: Readonly<Record<string, boolean | Readonly<Record<string, unknown>> | null>>;
    readonly ignores?: readonly string[];
    readonly tools?: Readonly<Partial<Record<"eslint" | "typecheck" | "knip", { readonly enabled: boolean }>>>;
  };
}

export interface ArchitectureChangeObservation {
  readonly entries: readonly { readonly path: string; readonly kind: "file" | "directory" | "missing" | "other" | "blocked"; readonly fingerprint?: string; readonly code?: string }[];
  readonly imports: readonly {
    readonly path: string;
    readonly specifier: string;
    readonly position: number;
    readonly end?: number;
    readonly syntax?: string;
    readonly literalSyntax?: string;
    readonly sourceKind?: string;
    readonly referenceKind?: "module" | "path-sensitive" | "unsupported-path";
    readonly target: string | null;
    readonly status: "resolved" | "unresolved";
    readonly automatic: false;
  }[];
  readonly limitations: readonly { readonly code: string; readonly path?: string; readonly message?: string; readonly position?: number }[];
  readonly publicEntrypoints?: readonly string[];
  readonly publicEntrypointCandidates?: readonly string[];
  readonly satisfyingPublicEntrypoints?: readonly string[];
}

export interface ArchitectureValueChange<T> {
  readonly id: string;
  readonly before: T | null;
  readonly after: T | null;
}

export interface ArchitectureBoundaryShape {
  readonly path: string;
  readonly nodeId?: string;
  readonly kind: ArchitectureNodeKind;
  readonly role: string;
  readonly module: string | null;
  readonly presence: ArchitectureNodePresence;
  readonly open: boolean;
  readonly allowFiles: boolean;
  readonly requirement: ArchitectureFileRequirement | null;
}

export interface ArchitectureChangeComparison {
  readonly apiVersion: "repoatlas.architecture-change/v1";
  readonly supported: boolean;
  readonly stateChange?: {
    readonly apiVersion: "repoatlas.state-change/v1";
    readonly before: readonly (ArchitectureStatePolicy & { readonly nodeId: string; readonly path: string; readonly kind: ArchitectureNodeKind; readonly role: string })[];
    readonly after: readonly (ArchitectureStatePolicy & { readonly nodeId: string; readonly path: string; readonly kind: ArchitectureNodeKind; readonly role: string })[];
  };
  readonly change: ArchitectureChangeRequest;
  readonly scope: { readonly kind: "repository" | "feature" | "application"; readonly application?: string; readonly feature?: string; readonly path: string; readonly module: string };
  readonly targetContract: Readonly<Record<string, unknown>>;
  readonly choices: {
    readonly explicit: readonly { readonly field: string; readonly before: unknown; readonly after: unknown }[];
    readonly effective: readonly ArchitectureValueChange<ArchitectureDecisionRecord>[];
    readonly extensions: readonly ArchitectureValueChange<ArchitectureExtensionRecord>[];
    readonly presets: readonly { readonly module: string; readonly before: ArchitecturePresetRecord | null; readonly after: ArchitecturePresetRecord | null }[];
  };
  readonly boundaries: readonly { readonly path: string; readonly before: ArchitectureBoundaryShape | null; readonly after: ArchitectureBoundaryShape | null }[];
  readonly moduleBoundaries: { readonly before: readonly ArchitectureBoundaryShape[]; readonly after: readonly ArchitectureBoundaryShape[] };
  readonly policies: { readonly bindings: readonly ArchitectureValueChange<ArchitecturePolicyBinding>[]; readonly analysis: "not-run" };
  readonly requirements: readonly ArchitectureSeedEntry[];
  readonly repositoryRequirements: readonly ArchitectureSeedEntry[];
  readonly observation: ArchitectureChangeObservation;
}

export function compareArchitectureChange(options: {
  readonly contract: Readonly<Record<string, unknown>>;
  readonly change: ArchitectureChangeRequest;
  readonly observation?: ArchitectureChangeObservation;
  readonly paths?: Readonly<Record<string, string | null>>;
}): ArchitectureChangeComparison;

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

export function createReferenceArchitecture(options?: ReferenceArchitectureOptions<ArchitectureInput>): DecisionReferenceArchitecture;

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
export const repositoryConfigSchema: ArchitectureJsonSchema;
export interface ClientTestingOptions {
  readonly runner?: "vitest";
  readonly layout?: "mirrored";
  readonly environment?: "jsdom";
  readonly coverage?: "v8" | "none";
}
export interface ApplicationDeclaration {
  readonly kind: "react-client";
  readonly root: string;
  readonly testing?: ClientTestingOptions | null;
}
export type Applications = Readonly<Record<string, ApplicationDeclaration>>;
export interface ResolvedClientApplication extends ApplicationDeclaration {
  readonly id: string;
  readonly paths: { readonly source: string; readonly features: string; readonly tests: string };
}
export const applicationCatalog: {
  readonly version: number;
  readonly defaultId: string;
  readonly defaultRoot: string;
  readonly kinds: Readonly<Record<"react-client", { readonly label: string; readonly description: string; readonly directories: Readonly<Record<"source" | "features" | "tests", string>> }>>;
};
export const applicationsConfigSchema: Readonly<Record<string, unknown>>;
export function normalizeApplications(value: Applications): Applications;
export function resolveClientApplication(value: Applications): ResolvedClientApplication;
export function resolveApplicationPaths(value: Applications, paths?: Partial<ReferenceArchitecturePaths>, options?: { readonly allowResolved?: boolean }): ReferenceArchitecturePaths;
export interface ClientTestingPlan extends Required<ClientTestingOptions> {
  readonly root: string;
  readonly source: string;
  readonly featureRoot: string | null;
  readonly e2eRoot: string;
  readonly setupFile: string;
  readonly supportRoot: string;
  readonly configFile: string;
  readonly manifest: string;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  readonly commands: { readonly test: string; readonly watch: string; readonly coverage?: string; readonly e2e?: string };
  readonly review: readonly string[];
}
export const clientTestingCatalog: {
  readonly version: number;
  readonly label: string;
  readonly description: string;
  readonly module: "tests";
  readonly scope: "application";
  readonly affects: readonly string[];
  readonly identity: { readonly icon: string; readonly accent: string };
  readonly decisions: Readonly<Record<keyof ClientTestingOptions, {
    readonly label: string; readonly description: string;
    readonly options: Readonly<Record<string, { readonly label: string; readonly description: string }>>;
  }>>;
  readonly defaults: Required<ClientTestingOptions>;
  readonly options: Readonly<Record<keyof ClientTestingOptions, readonly string[]>>;
  readonly review: readonly string[];
  readonly devDependencies: Readonly<Record<string, string>>;
};

export const repositoryConfigurationCatalog: Readonly<Record<string, unknown>>;
export function materializeRepositoryConfig(
  input?: Readonly<Record<string, unknown>>,
  options?: { readonly featureNames?: readonly string[] },
): Record<string, unknown>;

export function normalizeClientTesting(value?: ClientTestingOptions): Required<ClientTestingOptions>;
export function resolveClientTesting(paths: ReferenceArchitecturePaths, client?: ClientTestingOptions): ClientTestingPlan;
export interface PackageTestingOptions {
  readonly path: string;
  readonly source?: string;
  readonly tests?: string;
  readonly environment?: "node" | "jsdom";
  readonly coverage?: "v8" | "none";
}
export function normalizePackageTesting(value: PackageTestingOptions): Required<PackageTestingOptions>;
export function resolvePackageTesting(paths: ReferenceArchitecturePaths, entry: PackageTestingOptions): Omit<ClientTestingPlan, "environment" | "setupFile" | "e2eRoot"> & {
  readonly environment: "node" | "jsdom";
  readonly setupFile: string | null;
  readonly e2eRoot: null;
};
export interface LibraryIntegrationPackage {
  readonly name: string;
  /** Exact initial version used by generated projects. */
  readonly version: string;
  /** Supported installed major version. */
  readonly supportedMajor: number;
  readonly manifestFields: readonly string[];
  readonly featureRoles: readonly (ArchitectureLayer | "state")[];
  readonly featureModuleRoles?: Readonly<Record<string, readonly string[]>>;
  readonly repositoryRoles: readonly (ArchitectureLayer | "state" | "entrypoint")[];
  readonly repositoryNodes: readonly string[];
}
export interface LibraryIntegrationDefinition {
  readonly decision: string;
  readonly value: string;
  readonly label: string;
  readonly module: string;
  readonly scope: ArchitectureScope;
  readonly eslintAdapter?: string;
  readonly requires: readonly string[];
  readonly conflicts: readonly string[];
  readonly seed?: { readonly adapter: string; readonly example?: string; readonly requiredNodes: readonly string[] };
  readonly checks: { readonly imports: readonly string[]; readonly dependencies: readonly string[]; readonly usage: readonly string[] };
  readonly review: readonly string[];
  readonly packages: readonly LibraryIntegrationPackage[];
}
export interface LibraryIntegrationCatalog {
  readonly apiVersion: "repoatlas.library-integrations/v1";
  readonly integrations: Readonly<Record<string, LibraryIntegrationDefinition>>;
}
export interface ResolvedLibraryIntegration extends LibraryIntegrationDefinition {
  readonly id: string;
  readonly owner: string;
}
export const libraryIntegrationCatalog: LibraryIntegrationCatalog;
export function validateLibraryIntegrationCatalog(catalog?: LibraryIntegrationCatalog, options?: { readonly architectureCatalog?: ArchitectureDecisionCatalog; readonly ruleIds?: readonly string[] }): LibraryIntegrationCatalog;
export function resolveLibraryIntegrations(reference: DecisionReferenceArchitecture, options?: { readonly catalog?: LibraryIntegrationCatalog }): ResolvedLibraryIntegration[];
export function collectLibraryIntegrationDependencies(references: readonly DecisionReferenceArchitecture[], options?: { readonly catalog?: LibraryIntegrationCatalog }): Record<string, string>;
export function getSeedExampleAvailability(id: string, reference: DecisionReferenceArchitecture): { readonly available: boolean; readonly reasons: readonly string[] };
/** Null permits omission; otherwise explains the architecture or dependency constraint. */
export function getSeedExclusionReason(node: ArchitectureReferenceNode, reference?: DecisionReferenceArchitecture): string | null;
export function getNodeInspection(
  node: ArchitectureReferenceNode,
  decisions?: readonly ArchitectureDecisionRecord[],
  policies?: readonly ArchitecturePolicyBinding[],
  flows?: readonly ArchitectureFlow[],
  presets?: readonly ArchitecturePresetRecord[],
): ArchitectureNodeInspection;
export function resolveArchitecturePath(
  reference: DecisionReferenceArchitecture,
  path: string,
  kind?: ArchitectureNodeKind | "unknown",
): ArchitecturePathResolution;
