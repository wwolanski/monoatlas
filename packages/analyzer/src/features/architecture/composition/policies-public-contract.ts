import {
  resolveArchitecturePolicyModel as implementResolveArchitecturePolicyModel,
  getPolicyEffectMetadata as implementGetPolicyEffectMetadata,
  getRuleArchitectureMetadata as implementGetRuleArchitectureMetadata,
  validatePolicyEffectRegistry as implementValidatePolicyEffectRegistry,
} from "#src/features/architecture/composition/policy-effects.js";
import type {
  DecisionReferenceArchitecture, ArchitectureReferenceNode, ArchitecturePolicyModel,
  PolicyEffectMetadata, RuleArchitectureMetadata, ArchitectureDecisionCatalog, PolicyEffectCatalog,
} from "#src/features/architecture/domain/model.types.js";

export const publicResolveArchitecturePolicyModel = implementResolveArchitecturePolicyModel as (options?: {
  readonly references?: readonly DecisionReferenceArchitecture[];
  readonly nodes?: readonly Pick<ArchitectureReferenceNode, "path" | "kind">[];
}) => ArchitecturePolicyModel;

export const getPolicyEffectMetadata: (references?: readonly DecisionReferenceArchitecture[]) => PolicyEffectMetadata = implementGetPolicyEffectMetadata;

export const getRuleArchitectureMetadata: (ruleId: string) => RuleArchitectureMetadata = implementGetRuleArchitectureMetadata;

export const publicValidatePolicyEffectRegistry = implementValidatePolicyEffectRegistry as (catalog?: ArchitectureDecisionCatalog, registry?: Readonly<Record<string, Readonly<Record<string, unknown>>>>) => PolicyEffectCatalog;
