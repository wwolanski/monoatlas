import { resolveArchitecturePolicyModel, getPolicyEffectMetadata, getRuleArchitectureMetadata, validatePolicyEffectRegistry } from "#src/features/architecture/composition/policy-effects.js";
import type { ImportBoundaryCatalog, ImportBoundaryEndpoint, ImportBoundaryPolicy, ArchitectureImportModel } from "#src/features/architecture/domain/import-boundaries.types.js";
import { validateImportBoundaryCatalog, evaluateImportBoundaryPolicies } from "#src/features/architecture/domain/import-boundary-policies.js";
import { resolveArchitectureImportModel } from "#src/features/architecture/domain/import-model.js";
import type {
  DecisionReferenceArchitecture, ArchitectureReferenceNode, ArchitecturePolicyModel, PolicyEffectMetadata,
  RuleArchitectureMetadata, ArchitectureDecisionCatalog, PolicyEffectCatalog, ArchitecturePolicyProjection,
  ArchitectureNodeKind, ControlCoverage, ArchitecturePolicyInspection, ArchitectureControlExplanation,
} from "#src/features/architecture/domain/model.types.js";
import { validatePolicyEffectDefinitions } from "#src/features/architecture/domain/policy-effect-definitions.js";
import { getArchitecturePolicyProjection, getArchitecturePolicyInspection, explainArchitectureControl } from "#src/features/architecture/domain/policy-projection.js";

export const publicResolveArchitecturePolicyModel = resolveArchitecturePolicyModel as (options?: {
  readonly references?: readonly DecisionReferenceArchitecture[];
  readonly nodes?: readonly Pick<ArchitectureReferenceNode, "path" | "kind">[];
}) => ArchitecturePolicyModel;

export const publicGetPolicyEffectMetadata: (references?: readonly DecisionReferenceArchitecture[]) => PolicyEffectMetadata = getPolicyEffectMetadata;

export const publicGetRuleArchitectureMetadata: (ruleId: string) => RuleArchitectureMetadata = getRuleArchitectureMetadata;

export const publicValidatePolicyEffectRegistry = validatePolicyEffectRegistry as (catalog?: ArchitectureDecisionCatalog, registry?: Readonly<Record<string, Readonly<Record<string, unknown>>>>) => PolicyEffectCatalog;


export const publicGetArchitecturePolicyProjection: (model: ArchitecturePolicyModel, selector:
  | { readonly effectId: string; readonly policyId?: never; readonly owner?: string }
  | { readonly policyId: string; readonly effectId?: never; readonly owner?: string }) => ArchitecturePolicyProjection = getArchitecturePolicyProjection;

export const publicGetArchitecturePolicyInspection: (model: ArchitecturePolicyModel, options: {
  readonly path: string;
  readonly kind?: ArchitectureNodeKind | "unknown";
  readonly coverage?: ControlCoverage | null;
}) => ArchitecturePolicyInspection = getArchitecturePolicyInspection;

export const publicExplainArchitectureControl: (model: ArchitecturePolicyModel, options: {
  readonly ruleId: string;
  readonly path: string;
  readonly kind?: ArchitectureNodeKind | "unknown";
  readonly coverage?: ControlCoverage | null;
}) => ArchitectureControlExplanation = explainArchitectureControl;

export const publicValidateImportBoundaryCatalog: (catalog?: ImportBoundaryCatalog) => ImportBoundaryCatalog = validateImportBoundaryCatalog;

export const publicEvaluateImportBoundaryPolicies: (input: {
  readonly from: ImportBoundaryEndpoint;
  readonly to: ImportBoundaryEndpoint;
  readonly dependencyKind?: "import" | "export";
  readonly profile?: boolean;
}, options?: { readonly catalog?: ImportBoundaryCatalog }) => readonly ImportBoundaryPolicy[] = evaluateImportBoundaryPolicies;

export const publicResolveArchitectureImportModel: (options?: {
  readonly references?: readonly DecisionReferenceArchitecture[];
  readonly nodes?: readonly (Pick<ArchitectureReferenceNode, "path" | "kind"> & Partial<ArchitectureReferenceNode>)[];
}) => ArchitectureImportModel = resolveArchitectureImportModel;

export const publicValidatePolicyEffectDefinitions: (catalog: ArchitectureDecisionCatalog, options?: { readonly ruleIds?: readonly string[] }) => PolicyEffectCatalog = validatePolicyEffectDefinitions;
