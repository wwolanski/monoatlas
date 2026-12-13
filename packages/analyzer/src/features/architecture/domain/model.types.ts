import type { AuthoredClientArchitecture } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import type { OwnerHttpRuntimeOptionDefinition, OwnerHttpRuntimeOptionId, RepositoryOwner } from "#src/features/architecture/domain/repository-model.types.js";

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
  readonly selectors?: "colocated" | "directory";
  readonly subscriptions?: "selected" | "atomic";
  /** Integration availability; neither status proves arbitrary consumer behavior. */
  readonly status: "contract-only" | "runtime";
}

export interface SemanticIdentity {
  readonly icon: string;
  readonly color: string;
}

export interface ArchitectureNodeContribution {
  readonly markerTemplateId?: string;
  readonly markerTemplateVersion?: number;
  readonly uiRole?: "components" | "hooks" | "model" | "mapper" | "formatter";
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
  readonly nodes?: readonly ArchitectureNodeContribution[];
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
  readonly requiresNodes?: readonly string[];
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
  readonly state?: { readonly engineDecision: string; readonly bindingDecision?: string; readonly accessDecision?: string; readonly selectorDecision?: string; readonly subscriptionDecision?: string };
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
  readonly kind: "structure" | "imports" | "mechanism" | "responsibility" | "review";
  readonly rules: readonly string[];
  readonly description: string;
}

export interface ArchitecturePolicyDefinition {
  readonly label: string;
  readonly description: string;
  readonly modules: readonly string[];
  readonly nodeIds?: readonly string[];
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
  readonly policyEffects: PolicyEffectCatalog;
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
    readonly publicExports?: readonly { readonly nodeId: string; readonly name: string; readonly targetNodeId: string; readonly requires?: readonly string[]; readonly runtimeView?: boolean }[];
  }>>;
}

export type PolicyEffectKind = "responsibility-location" | "mechanism-use" | "dependency-access" | "structural-requirement";
export type PolicyEffectPurpose = "establishment" | "parameterization" | "target";
export type PolicyEffectApplicability = "applicable" | "out-of-scope" | "unknown";
/** Future projection dimensions have separate semantics; M1 does not evaluate them. */
export type PolicyEffectPermission = "allowed" | "forbidden" | "conditional" | "mixed" | "out-of-scope" | "unknown" | "unsupported";
export type PolicyEffectPresence = "required" | "optional" | "forbidden" | "mixed" | "out-of-scope" | "unknown";
export type PolicyEffectInput = {
  readonly influence: "availability" | "scope" | "context";
  readonly purposes: readonly PolicyEffectPurpose[];
} & (
  | { readonly source: "decision"; readonly id: string }
  | { readonly source: "catalog-contract"; readonly id: string }
  | { readonly source: "role"; readonly field: "role" | "uiRole" | "stateRole" | "owner" | "module" }
  | { readonly source: "state-contract"; readonly field: "statePolicy" }
);

export interface PolicyEffectSelector {
  readonly role?: readonly (ArchitectureLayer | "entrypoint" | "state")[];
  readonly uiRole?: readonly ("components" | "hooks" | "model" | "mapper" | "formatter")[];
  readonly stateRole?: readonly ArchitectureStatePolicy["responsibility"][];
}

export interface PolicyEffectDefinition {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly policy: string;
  readonly kind: PolicyEffectKind;
  readonly scope: ArchitectureScope;
  readonly module: string;
  /** Additional modules whose resolved targets are constrained by this owner. */
  readonly affects?: readonly string[];
  readonly subject: string;
  readonly area: PolicyEffectSelector;
  readonly targets: PolicyEffectSelector;
  readonly parameters: Readonly<Record<string, PolicyEffectInput>>;
  readonly establishedBy: string;
  readonly when?: readonly { readonly decision: string; readonly values: readonly string[] }[];
  readonly conditions: readonly { readonly id: string; readonly description: string }[];
  readonly checks: readonly { readonly rule: string; readonly evidence: string; readonly limitations: string }[];
  readonly combination: "all-constraints";
  readonly projection: { readonly support: "metadata-only"; readonly reason: string };
}

export interface PolicyEffectCatalog {
  readonly apiVersion: "monoatlas.policy-effect-definitions/v1";
  readonly definitions: readonly PolicyEffectDefinition[];
}

export interface PolicyEffectInstance {
  readonly definitionId: string;
  readonly instanceId: string;
  readonly scope: ArchitectureScope;
  readonly owner: string;
  readonly module: string;
  readonly affects?: readonly string[];
  readonly policy: string;
  readonly kind: PolicyEffectKind;
  readonly subject: string;
  readonly parameters: Readonly<Record<string, string | null>>;
  readonly origins: readonly {
    readonly parameter: string; readonly purpose: PolicyEffectPurpose;
    readonly decision?: ArchitectureDecisionRecord & { readonly kind: "decision" };
    readonly catalog?: { readonly kind: "catalog-contract"; readonly id: string; readonly module: string };
  }[];
  readonly applicability: PolicyEffectApplicability;
  readonly area: PolicyEffectSelector;
  readonly targets: PolicyEffectSelector;
  readonly unresolvedInputs: readonly (Exclude<PolicyEffectInput, { readonly source: "decision" | "catalog-contract" }> & {
    readonly parameter: string; readonly status: "context-required";
  })[];
  readonly conditions: PolicyEffectDefinition["conditions"];
  readonly checks: PolicyEffectDefinition["checks"];
  readonly combination: "all-constraints";
  readonly projection: PolicyEffectDefinition["projection"];
  readonly execution: null;
}

export interface PolicyEffectMetadata {
  readonly apiVersion: "monoatlas.policy-effect-metadata/v1";
  readonly status: "metadata-only" | "no-profile";
  readonly effects: readonly PolicyEffectInstance[];
}

export interface PolicyEffectEvaluation {
  readonly permission: PolicyEffectPermission;
  readonly presence: PolicyEffectPresence;
  readonly conditions: readonly { readonly id: string; readonly description: string }[];
  readonly reason: string;
}

export interface PolicyEffectProjectionSupport {
  readonly support: "spatial" | "unsupported";
  readonly reason: string;
}

export interface PolicyEffectLocation extends PolicyEffectEvaluation {
  readonly path: string;
  readonly nodeId: string;
}

/** A resolved effect includes its spatial evaluation over the full architecture boundaries. */
export interface ResolvedPolicyEffect extends Omit<PolicyEffectInstance, "projection"> {
  readonly label: string;
  readonly description: string;
  readonly projection: PolicyEffectProjectionSupport;
  readonly locations: readonly PolicyEffectLocation[];
}

export type PolicyModelBoundary = Pick<ArchitectureReferenceNode,
  "path" | "kind" | "nodeId" | "owner" | "role" | "module" | "uiRole" | "stateRole" |
  "statePolicy" | "presence" | "open" | "allowFiles" | "provenance">;

export type PolicyEffectContextInput = Exclude<PolicyEffectInput, { readonly source: "decision" | "catalog-contract" }> & {
  readonly parameter: string;
} & (
  | { readonly status: "resolved"; readonly value: string | ArchitectureStatePolicy | null; readonly origins: readonly ArchitectureOrigin[] }
  | { readonly status: "context-required"; readonly value?: never }
);

export interface PolicyEffectContext {
  readonly boundary: PolicyModelBoundary | null;
  readonly inputs: readonly PolicyEffectContextInput[];
}

export interface ArchitecturePolicyModel {
  readonly apiVersion: "monoatlas.policy-model/v1";
  readonly status: "ready" | "no-profile";
  readonly effects: readonly ResolvedPolicyEffect[];
  readonly boundaries: readonly PolicyModelBoundary[];
  readonly nodes: readonly { readonly path: string; readonly kind: ArchitectureNodeKind }[];
}

type PolicyProjectionEvaluation = PolicyEffectEvaluation;

export interface ArchitecturePolicyProjection {
  readonly apiVersion: "monoatlas.policy-projection/v1";
  readonly status: "ready" | "no-profile" | "unsupported";
  readonly subject: { readonly effectId?: string; readonly policyId?: string; readonly owner?: string };
  readonly effects: readonly ResolvedPolicyEffect[];
  readonly nodes: readonly ({ readonly path: string; readonly kind: ArchitectureNodeKind } & {
    readonly effects: readonly {
      readonly instanceId: string; readonly definitionId: string; readonly subject: string;
      readonly evaluation: PolicyProjectionEvaluation; readonly relation: "local" | "inherited" | "conditional" | "descendant-summary";
      readonly recognized: boolean;
    }[];
    readonly subjects: readonly { readonly subject: string; readonly permission: PolicyEffectPermission; readonly presence: PolicyEffectPresence }[];
  })[];
  readonly hiddenTargets: readonly { readonly instanceId: string; readonly path: string }[];
  readonly limitations: readonly string[];
}

export interface ArchitecturePolicyInspection {
  readonly apiVersion: "monoatlas.policy-inspection/v1";
  readonly path: string;
  readonly status: "available" | "no-profile" | "unrecognized";
  readonly effects: readonly {
    readonly effect: ResolvedPolicyEffect;
    readonly evaluation: PolicyEffectEvaluation;
    readonly relation: "local" | "inherited" | "conditional" | "descendant-summary";
    readonly context: PolicyEffectContext;
    readonly coverage: readonly (ControlCoverage["rules"][number] | null)[];
    readonly execution: null;
  }[];
  readonly controls: readonly {
    readonly ruleId: string;
    readonly effects: ArchitecturePolicyInspection["effects"];
    readonly coverage: ControlCoverage["rules"][number] | null;
    readonly execution: null;
  }[];
}

export interface ArchitectureControlExplanation {
  readonly apiVersion: "monoatlas.control-explanation/v1";
  readonly path: string;
  readonly ruleId: string;
  readonly status: "available" | "no-profile" | "unrecognized" | "unsupported";
  readonly effects: ArchitecturePolicyInspection["effects"];
  readonly coverage: ControlCoverage["rules"][number] | null;
  readonly execution: null;
}

export interface PolicyEffectComparisonEntry {
  readonly instanceId: string;
  readonly definitionId: string;
  readonly owner: string;
  readonly status: "added" | "removed" | "unchanged" | "origins-only" | "changed";
  readonly changed: readonly ("parameters" | "scope" | "conditions" | "origins")[];
  readonly semanticChange: boolean;
  readonly description: string;
  readonly before: ResolvedPolicyEffect | null;
  readonly after: ResolvedPolicyEffect | null;
}

export interface PolicyEffectComparison {
  readonly apiVersion: "monoatlas.policy-comparison/v1";
  readonly status: "unchanged" | "changed";
  readonly semanticChange: boolean;
  readonly changes: readonly PolicyEffectComparisonEntry[];
  readonly description: string;
}

export interface PolicyEffectDecisionMetadata {
  readonly id: string; readonly label: string; readonly description: string;
  readonly scope: ArchitectureScope; readonly module: string;
  readonly requires: ArchitectureRequirement;
  readonly options: readonly {
    readonly value: string; readonly label: string; readonly description: string;
    readonly requires?: ArchitectureRequirement;
    readonly requiresNodes?: readonly string[];
    readonly requiresDecisions?: Readonly<Record<string, readonly string[]>>;
    readonly requiresLayers?: readonly ArchitectureLayer[];
  }[];
}

export interface RuleArchitectureMetadata {
  readonly apiVersion: "monoatlas.rule-architecture-metadata/v3";
  readonly ruleId: string;
  readonly status: "declared" | "unmapped";
  readonly reason: string;
  readonly projection: PolicyEffectProjectionSupport;
  readonly httpOption?: {
    readonly id: OwnerHttpRuntimeOptionId;
    readonly module: "http";
    readonly scope: "application";
    readonly path: string;
    readonly definition: OwnerHttpRuntimeOptionDefinition;
  };
  readonly effects: readonly (Omit<PolicyEffectDefinition, "projection"> & {
    readonly projection: PolicyEffectProjectionSupport;
    readonly inputs: readonly (PolicyEffectInput & {
      readonly parameter: string;
      readonly decision?: PolicyEffectDecisionMetadata;
      readonly contracts?: readonly {
        readonly module: string; readonly scope: ArchitectureScope; readonly extension: string | null;
        readonly decisions: Readonly<Record<string, PolicyEffectDecisionMetadata>>;
      }[];
    })[];
  })[];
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
  | { readonly kind: "example"; readonly id: string; readonly scope: "feature"; readonly owner: string; readonly source: "catalog" }
  | { readonly kind: "blueprint"; readonly id: string; readonly value?: string | boolean; readonly scope?: string; readonly owner?: string; readonly source?: string }
  | ({ readonly kind: "extension"; readonly value?: string | boolean } & ArchitectureExtensionRecord)
  | ({ readonly kind: "decision" } & ArchitectureDecisionRecord);

export interface ArchitectureReferenceNode {
  readonly uiRole?: "components" | "hooks" | "model" | "mapper" | "formatter";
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
  readonly provenance?: readonly ArchitectureOrigin[];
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
  readonly targetOwners?: readonly string[];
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
  readonly apiVersion: "monoatlas.architecture-options/v1";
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
  "provider-disabled" | "command-excluded" | "failed" | "violations" | "passed" | "unknown" | "review" | "out-of-scope";

export interface ControlExecutor {
  readonly provider: string; readonly integration: string; readonly rule: string;
  readonly file?: string;
  readonly messageIds?: readonly string[];
}

export interface ExecutionEvidence {
  readonly apiVersion: "monoatlas.execution/v1";
  readonly records: readonly {
    readonly executor: ControlExecutor;
    /** Required to attribute observed coverage when an executor implements several rules. */
    readonly ruleId?: string;
    readonly status: "completed" | "failed";
    readonly scope: { readonly kind: "paths" | "repository" | "projects"; readonly paths: readonly string[]; readonly coverage: "observed" | "unknown"; readonly description: string };
    readonly error?: string;
  }[];
}

export interface ControlCoverage {
  readonly apiVersion: "monoatlas.control-coverage/v1";
  readonly scope: { readonly kind: "repository" | "path"; readonly path?: string };
  readonly analysis: { readonly status: "recorded" | "not-run" };
  readonly assessmentRun?: { readonly runId: string; readonly planDigest: string; readonly freshness: "current" | "stale" | "unknown" };
  readonly rules: readonly {
    readonly ruleId: string; readonly capability: string | null; readonly certainty: string | null;
    readonly configuration: { readonly enabled: boolean | null; readonly severity: string | null; readonly exceptions: readonly string[]; readonly excepted: boolean | null };
    readonly status: ControlStatus;
    readonly executors: readonly { readonly executor: ControlExecutor; readonly availability: "available" | "unavailable" | "unknown";
      readonly provider: { readonly enabled?: boolean; readonly selected?: boolean }; readonly status: ControlStatus;
      readonly evidence: ExecutionEvidence["records"]; readonly error?: string }[];
    readonly findings: readonly { readonly ruleId: string; readonly location?: { readonly file?: string } }[];
    readonly applications?: readonly ControlApplicationCoverage[];
  }[];
  readonly reviews: readonly { readonly id: string; readonly label: string; readonly description: string; readonly status: "review" }[];
}

interface ControlApplicationCoverage {
  readonly id: string;
  readonly ruleId: string;
  readonly owner: string;
  readonly scope: "repository" | "feature";
  readonly applicability: "applicable" | "out-of-scope" | "unknown";
  readonly target: { readonly id: string; readonly owner: string; readonly module?: string; readonly paths: readonly string[];
    readonly excludedPaths?: readonly string[]; readonly selector?: Readonly<Record<string, readonly string[]>> };
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly conditions: readonly unknown[];
  readonly origins: readonly unknown[];
  readonly controls: { readonly enabled: boolean; readonly severity: "error" | "warning" | "info";
    readonly exceptions: readonly string[]; readonly options: Readonly<Record<string, unknown>> };
  /** Null means no full run record was supplied to this inspection. */
  readonly assessmentStatus: "not-run" | "not-in-run" | "recorded" | "incomplete";
  readonly obligations: readonly {
    readonly obligationId: string;
    readonly workspaceId: string | null;
    readonly workspaceRoot: string | null;
    readonly workspaceOwner: { readonly kind: string; readonly workspaceId?: string; readonly applicationId?: string;
      readonly technicalId?: string; readonly packageId?: string } | null;
    readonly kind: "project" | "paths" | "repository" | "empty";
    readonly paths: readonly string[];
    readonly selection: string | null;
    readonly controls: { readonly enabled: boolean; readonly severity: "error" | "warning" | "info";
      readonly exceptions: readonly string[]; readonly options: Readonly<Record<string, unknown>> };
    readonly assessment: { readonly verdict: "passed" | "violated" | "inconclusive" | null;
      readonly gaps: readonly string[]; readonly reason: string } | null;
    readonly missingEvidenceIds: readonly string[];
    readonly bindings: readonly {
      readonly bindingId: string;
      readonly executor: ControlExecutor;
      readonly element: string | null;
      readonly profile: string;
      readonly supportsOwner: boolean | null;
      readonly command: string;
      readonly flags: readonly string[];
      readonly workId: string | null;
      readonly selected: boolean | null;
      readonly enabled: boolean;
      readonly available: boolean | null;
      readonly reason: string | null;
      readonly evidence: readonly {
        readonly evidenceId: string;
        readonly status: string;
        readonly freshness: "current" | "stale" | "unknown";
        readonly recognized: readonly string[];
        readonly covered: readonly string[];
        readonly coverage: string;
        readonly severity: string;
        readonly limitation?: string;
        readonly findings: readonly { readonly diagnosticIndex: number | null; readonly sourceIndex: number;
          readonly exception: string | null; readonly location?: { readonly file?: string; readonly line?: number; readonly column?: number };
          readonly severity: string; readonly effective: boolean }[];
      }[];
    }[];
  }[] | null;
}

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

export interface PortAdapterLocation {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
}

export interface PortAdapterSymbol {
  readonly repositoryOwner?: RepositoryOwner;
  readonly id: string;
  readonly owner: string;
  readonly file: string;
  readonly name: string;
  readonly responsibilities: readonly string[];
  readonly direction?: "in" | "out";
  readonly location: PortAdapterLocation;
  readonly provenance?: string;
}

export interface PortAdapterRelation {
  readonly kind: "declaration" | "use" | "implementation" | "composition" | "binding";
  readonly source: string;
  readonly target: string;
  readonly location: PortAdapterLocation;
  readonly provenance: string;
  readonly recognition: "recognized" | "declared";
}

export interface PortAdapterBinding {
  readonly owner: string;
  readonly composition: string;
  readonly operation: string;
  readonly entries?: readonly string[];
  readonly parameter: number;
  readonly dependency?: string;
  readonly ports: readonly string[];
  readonly location: PortAdapterLocation;
  readonly status: "bound" | "missing" | "mismatched" | "unknown";
  readonly candidates: readonly {
    readonly kind: "adapter" | "application" | "forwarded";
    readonly symbolId: string;
    readonly location: PortAdapterLocation;
  }[];
  readonly reason?: string;
  readonly repositoryOwner?: {
    readonly kind: string;
    readonly applicationId?: string;
    readonly packageId?: string;
    readonly unitId?: string;
    readonly workspaceId?: string;
  };
}

export interface PortAdapterGraph {
  readonly apiVersion: "monoatlas.ports-and-adapters/v1";
  readonly status: "not-run" | "observed" | "unknown" | "error";
  readonly boundaries: readonly { readonly owner: string; readonly repositoryOwner?: RepositoryOwner; readonly nodeId: string; readonly path: string;
    readonly role: string; readonly responsibility: string; readonly direction?: "in" | "out";
    readonly provenance: readonly ArchitectureOrigin[] }[];
  readonly symbols: readonly PortAdapterSymbol[];
  readonly relations: readonly PortAdapterRelation[];
  readonly bindings?: readonly PortAdapterBinding[];
  readonly adapterPoints: readonly { readonly symbolId: string; readonly file: string; readonly name: string;
    readonly location: PortAdapterLocation; readonly status: "declared" | "missing" | "invalid" | "unknown";
    readonly ports: readonly string[]; readonly reason?: string;
    readonly owner?: string; readonly direction?: "in" | "out";
    readonly portBindings?: readonly { readonly id: string; readonly owner: string; readonly direction: "in" | "out" }[] }[];
  readonly unknown: readonly { readonly code?: string; readonly file?: string; readonly reason?: string;
    readonly message?: string; readonly line?: number; readonly column?: number; readonly location?: PortAdapterLocation }[];
}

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

export interface ArchitectureImportContext extends ImportBoundaryEndpoint {
  readonly uiRole?: ArchitectureReferenceNode["uiRole"];
  readonly role?: string;
  readonly nodeId?: string;
  readonly module?: string;
  readonly responsibility?: string;
  readonly boundaryPath?: string;
  readonly statePolicy?: ArchitectureStatePolicy;
  readonly explicitPortApplicability?: PolicyEffectApplicability;
  readonly explicitPortBoundary?: string;
  readonly portAdapterApplicability?: Readonly<Record<string, PolicyEffectApplicability>>;
}

export interface ArchitectureImportExplicitPortPolicy {
  readonly effect: Pick<PolicyEffectInstance, "definitionId" | "owner" | "applicability">;
  readonly reference: {
    readonly profile: "feature-layered";
    readonly version: 2;
    readonly nodes: readonly Pick<DecisionArchitectureReferenceNode, "nodeId" | "owner" | "path" | "role">[];
  };
  readonly node: Pick<ArchitectureReferenceNode, "owner" | "role" | "path">;
}

export interface ArchitectureImportPortAdapterPolicy {
  readonly effects: Readonly<Record<string, Pick<PolicyEffectInstance, "definitionId" | "owner" | "applicability">>>;
  readonly reference: {
    readonly profile: "feature-layered";
    readonly version: 2;
    readonly nodes: readonly Pick<DecisionArchitectureReferenceNode, "nodeId" | "owner" | "path" | "role" | "module" | "responsibility">[];
  };
}

/** Serializable resolved architecture, independent of rule execution settings. */
export interface ArchitectureImportModel {
  readonly apiVersion: "monoatlas.import-model/v1";
  readonly enforcement: "not-evaluated";
  readonly policies: readonly ImportBoundaryPolicy[];
  readonly explicitPortPolicies: Readonly<Record<string, ArchitectureImportExplicitPortPolicy>>;
  readonly portAdapterPolicies: Readonly<Record<string, ArchitectureImportPortAdapterPolicy>>;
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
  readonly apiVersion: "monoatlas.import-projection/v1";
  readonly sourcePath: string;
  readonly available: boolean;
  readonly targets: readonly ArchitectureImportTarget[];
  readonly limitations: readonly string[];
}

export interface ArchitectureSeedEntry extends ArchitectureReferenceNode {
  readonly content?: string;
  readonly reason: {
    readonly code: string;
    readonly message: string;
  };
  readonly provenance: readonly ArchitectureOrigin[];
}

export interface ArchitectureSeedPlan {
  readonly apiVersion: "monoatlas.architecture-seed/v2";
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

export interface SeedDesign {
  readonly apiVersion: "monoatlas.seed-design/v2";
  readonly catalogFingerprint: string;
  readonly architecture: AuthoredClientArchitecture;
  readonly applications: Applications;
  /** Resolved projection; configure an application's root instead of editing these paths. */
  readonly paths: SeedPaths;
  readonly selection: SeedSelection;
}

/** Composition adds parent directories and repository files without architecture nodes. */
export interface SeedProjectEntry extends Partial<ArchitectureSeedEntry> {
  readonly path: string;
  readonly kind: ArchitectureNodeKind;
  readonly reason: ArchitectureSeedEntry["reason"];
  readonly repositoryOwners?: readonly {
    readonly kind: "application" | "server" | "package";
    readonly id: string;
    readonly workspaceId: string;
  }[];
  readonly technical: boolean;
  readonly contentFingerprint?: string;
}

export interface SeedProject {
  readonly apiVersion: "monoatlas.seed-project/v1";
  readonly design: SeedDesign;
  readonly architecture: SeedDesign["architecture"];
  readonly entries: readonly SeedProjectEntry[];
  readonly references: readonly DecisionReferenceArchitecture[];
  readonly fingerprint: string;
}
export interface SeedDesignOptions {
  readonly runtime?: SeedRuntime;
  readonly architecture?: ArchitectureInput | AuthoredClientArchitecture;
  readonly applications?: Applications;
  readonly paths?: { readonly packages?: string | null };
  readonly featureNames?: readonly string[];
  readonly selection?: Partial<SeedSelection>;
}
export interface SeedPresetMetadata {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly description: string;
  readonly featureNames: readonly string[];
  readonly architecture: ArchitectureInput;
  readonly selection: Partial<SeedSelection>;
}

/** A concrete application owns every client architecture change. */
export interface ApplicationChangeScope {
  readonly kind: "application";
  readonly applicationId: string;
}
export type ArchitectureChangeScope = ApplicationChangeScope;
export type AddFeatureApplicationScope = ApplicationChangeScope;

interface ArchitectureChangeRequestFields {
  readonly testing?: ClientTestingOptions;
  /** Complete explicit add-package fields; Node planning validates them together. */
  readonly packageId?: string;
  readonly workspaceId?: string;
  readonly name?: string;
  readonly root?: string;
  readonly blueprint?: "contracts" | "pure" | "browser" | "node" | "tooling";
  readonly distribution?: "source" | "publishable";
  readonly examples?: boolean;
  readonly consumers?: readonly string[];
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

/** A pure catalog comparison is already isolated to one application's contract. */
export type ArchitectureContractChangeRequest = ArchitectureChangeRequestFields & {
  readonly kind: string;
  readonly feature?: string;
  readonly scope?: { readonly kind: "repository" };
};

/** Filesystem planning always identifies the owner of the change. */
export type ArchitectureChangeRequest =
  | ConfigurePackagePortsChangeRequest
  | (ArchitectureChangeRequestFields & {
      readonly kind: "add-feature" | "organize-api" | "configure-library" | "configure-ports-and-adapters";
      readonly feature: string;
      readonly scope: ApplicationChangeScope;
    })
  | (ArchitectureChangeRequestFields & {
      readonly kind: "configure-state" | "configure-architecture";
      readonly feature?: string;
      readonly scope: ApplicationChangeScope;
    })
  | (ArchitectureChangeRequestFields & {
      readonly kind: "configure-tests";
      readonly feature?: never;
      readonly scope: ApplicationChangeScope;
    });

/** Adopt exact, reviewed Fastify route observations into one application's contract. */
export interface ConfigureFastifyRoutesChangeRequest {
  readonly kind: "configure-fastify-routes";
  readonly scope: ApplicationChangeScope;
  readonly routes: readonly { readonly method: string; readonly url: string; readonly allowWeakening?: true }[];
  readonly expectedFingerprint: string;
}

/** Strict public shape for configure-ports-and-adapters JSON requests. */
export type ConfigurePackagePortsChangeRequest = {
  readonly kind: "configure-ports-and-adapters";
  readonly scope: { readonly kind: "package"; readonly packageId: string; readonly feature?: string };
  readonly feature?: never;
} & (
  | { readonly extensions: { readonly "ports-and-adapters": true };
      readonly decisions: { readonly "ports-and-adapters-layout": "flat" | "directional" } }
  | { readonly extensions: { readonly "ports-and-adapters": false };
      readonly decisions: { readonly "ports-and-adapters-layout": null } }
);

export type ConfigurePortsAndAdaptersChangeRequest = ConfigurePackagePortsChangeRequest | {
  readonly kind: "configure-ports-and-adapters";
  readonly feature: string;
  readonly extensions?: Readonly<{ "ports-and-adapters": boolean }>;
  readonly scope: ApplicationChangeScope;
  readonly decisions?: Readonly<{ "ports-and-adapters-layout": "flat" | "directional" }>;
  readonly presets?: never;
  readonly policy?: never;
  readonly moves?: never;
  readonly testing?: never;
}

export interface ArchitectureChangeObservation {
  readonly portsAndAdapters?: PortAdapterGraph;
  readonly targetPortsAndAdapters?: PortAdapterGraph;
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

export interface ArchitectureChangeComparison<TComparison = unknown> {
  readonly apiVersion: "monoatlas.architecture-change/v3";
  readonly comparison: TComparison;
  readonly supported: boolean;
  readonly stateChange?: {
    readonly apiVersion: "monoatlas.state-change/v1";
    readonly before: readonly (ArchitectureStatePolicy & { readonly nodeId: string; readonly path: string; readonly kind: ArchitectureNodeKind; readonly role: string })[];
    readonly after: readonly (ArchitectureStatePolicy & { readonly nodeId: string; readonly path: string; readonly kind: ArchitectureNodeKind; readonly role: string })[];
  };
  readonly change: ArchitectureContractChangeRequest;
  readonly scope: { readonly kind: "repository" | "feature" | "application" | "package"; readonly application?: string; readonly feature?: string; readonly packageId?: string; readonly path: string; readonly module: string };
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
  readonly portTransition?: ArchitecturePortTransitionPreview;
  readonly contractTransition?: ArchitectureContractTransition;
  readonly requirements: readonly ArchitectureSeedEntry[];
  readonly repositoryRequirements: readonly ArchitectureSeedEntry[];
  readonly observation: ArchitectureChangeObservation;
}

export interface ArchitectureTransitionLocation {
  readonly nodeId: string;
  readonly path: string;
  readonly kind: ArchitectureNodeKind;
  readonly role: string;
  readonly module: string;
  readonly responsibility: string | null;
  readonly presence: ArchitectureNodePresence;
}

export interface ArchitectureContractTransition {
  readonly apiVersion: "monoatlas.contract-transition/v1";
  readonly id: "ports-and-adapters" | "global-styles";
  readonly before: readonly ArchitectureTransitionLocation[];
  readonly after: readonly ArchitectureTransitionLocation[];
  readonly preservedFiles: readonly string[];
  readonly imports: ArchitectureChangeObservation["imports"];
  readonly analysis: "not-run";
  readonly tasks: readonly {
    readonly code: string;
    readonly message: string;
    readonly automatic: false;
    readonly path?: string;
    readonly files?: readonly string[];
    readonly relations?: readonly PortAdapterRelation[];
    readonly locations?: readonly (ArchitectureTransitionLocation & { readonly phase: "before" | "after" })[];
  }[];
}

export interface ArchitecturePortTransitionPreview {
  readonly relations: { readonly before: PortAdapterGraph; readonly targetAssessment: PortAdapterGraph };
  readonly apiVersion: "monoatlas.ports-and-adapters-transition-preview/v1";
  readonly direction: "off-to-on" | "on-to-off" | "flat-to-directional" | "directional-to-flat" | "unchanged";
  readonly targetEnabled: boolean;
  readonly targetContract: {
    readonly extension: { readonly id: "ports-and-adapters"; readonly enabled: boolean };
    readonly layout: "flat" | "directional" | null;
    readonly portsDirectory: string | null;
    readonly adaptersDirectory: string | null;
  };
  readonly boundaryChanges: readonly { readonly path: string; readonly before: ArchitectureBoundaryShape | null; readonly after: ArchitectureBoundaryShape | null }[];
  readonly policyChanges: readonly ArchitectureValueChange<ArchitecturePolicyBinding>[];
  readonly policyControls?: readonly { readonly field: string; readonly before: unknown; readonly after: unknown; readonly weakening: boolean; readonly reasons: readonly string[] }[];
  readonly observation: {
    readonly before: { readonly files: readonly string[]; readonly imports: ArchitectureChangeObservation["imports"] };
    readonly after: { readonly files: readonly string[]; readonly imports: ArchitectureChangeObservation["imports"] };
    readonly afterBasis: "current-filesystem-under-target-contract";
  };
  readonly preservedFiles: readonly string[];
}

export interface ReferenceArchitecturePaths {
  readonly source?: string;
  readonly features?: string | null;
  readonly packages?: string | null;
  readonly tests?: string | null;
}

export interface ReferenceArchitectureOptions<TArchitecture extends ArchitectureInput | ExplicitArchitecture | NormalizedArchitecture> {
  readonly architecture?: TArchitecture;
  readonly paths?: ReferenceArchitecturePaths;
  readonly featureName?: string;
}

export interface ArchitectureJsonSchema {
  readonly $schema?: string;
  readonly title?: string;
  readonly type?: string;
  readonly [keyword: string]: unknown;
}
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
export interface PackageTestingOptions {
  readonly path: string;
  readonly source?: string;
  readonly tests?: string;
  readonly environment?: "node" | "jsdom";
  readonly coverage?: "v8" | "none";
}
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
  readonly apiVersion: "monoatlas.library-integrations/v1";
  readonly integrations: Readonly<Record<string, LibraryIntegrationDefinition>>;
}
export interface ResolvedLibraryIntegration extends LibraryIntegrationDefinition {
  readonly id: string;
  readonly owner: string;
}
