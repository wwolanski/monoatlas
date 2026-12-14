import {
  resolveArchitecturePolicyModel,
  getPolicyEffectMetadata,
  getRuleArchitectureMetadata,
  validatePolicyEffectRegistry,
} from "#src/features/architecture/composition/policy-effects.js";
import type {
  DecisionReferenceArchitecture, ArchitectureReferenceNode, ArchitecturePolicyModel,
  PolicyEffectMetadata, RuleArchitectureMetadata, ArchitectureDecisionCatalog, PolicyEffectCatalog,
} from "#src/features/architecture/domain/model.types.js";

export const publicResolveArchitecturePolicyModel = resolveArchitecturePolicyModel as (options?: {
  readonly references?: readonly DecisionReferenceArchitecture[];
  readonly nodes?: readonly Pick<ArchitectureReferenceNode, "path" | "kind">[];
}) => ArchitecturePolicyModel;

export const publicGetPolicyEffectMetadata: (references?: readonly DecisionReferenceArchitecture[]) => PolicyEffectMetadata = getPolicyEffectMetadata;

export const publicGetRuleArchitectureMetadata: (ruleId: string) => RuleArchitectureMetadata = getRuleArchitectureMetadata;

export const publicValidatePolicyEffectRegistry = validatePolicyEffectRegistry as (catalog?: ArchitectureDecisionCatalog, registry?: Readonly<Record<string, Readonly<Record<string, unknown>>>>) => PolicyEffectCatalog;
