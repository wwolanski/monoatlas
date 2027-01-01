import type { OwnerHttpRuntimeOptionPreview } from "#src/features/architecture/composition/inspection-public-contract.types.js";
import { getRepositoryModelReference, inspectRepositoryModelPath } from "#src/features/architecture/composition/repository-model.js";
import { inspectRepositoryModelReference } from "#src/features/architecture/composition/repository-path-inspection.js";
import { previewRepositoryHttpRuntimeOptions } from "#src/features/architecture/composition/repository-server-options.js";
import { extensionRelationships } from "#src/features/architecture/domain/choice-explanation.js";
import type { ArchitectureExplanationNode, ArchitectureChoiceRelationship } from "#src/features/architecture/domain/choice-explanation.types.js";
import { getArchitectureOptions } from "#src/features/architecture/domain/decision-options.js";
import type { PortAdapterGraph } from "#src/features/architecture/domain/import-boundaries.types.js";
import type {
  DecisionReferenceArchitecture, ArchitectureReferenceNode, ReferenceArchitecture, ArchitectureOptions,
  ArchitectureNodeKind, ArchitectureDecisionRecord, ArchitecturePolicyBinding, ArchitectureFlow,
  ArchitecturePresetRecord, ArchitectureNodeInspection, ArchitecturePathResolution, ArchitectureRequirement,
} from "#src/features/architecture/domain/model.types.js";
import { getNodeInspection, resolveArchitecturePath } from "#src/features/architecture/domain/node-inspection.js";
import type { AuthoredRepositoryConfig } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import { getDeclaredPortAdapterRelations } from "#src/features/architecture/domain/port-adapter-relations.js";
import type { RepositoryModelConfig, RepositoryModelReference, RepositoryModelInspection } from "#src/features/architecture/domain/repository-model.types.js";
import { getSeedExampleAvailability, getSeedExclusionReason } from "#src/features/architecture/domain/seed-selection.js";

export const publicPreviewRepositoryHttpRuntimeOptions = previewRepositoryHttpRuntimeOptions as (config: RepositoryModelConfig | AuthoredRepositoryConfig, applicationId: string, proposed: unknown) => OwnerHttpRuntimeOptionPreview;

interface ConfigurationSources {
  readonly ownerConfigurationVersion?: 2 | 3 | 4;
  readonly authoredConfiguration?: unknown;
  readonly configurationMounts?: readonly { readonly file: string; readonly keys: readonly (string | number)[] }[];
}

export const publicGetRepositoryModelReference: (config: unknown, options?: ConfigurationSources) => RepositoryModelReference = getRepositoryModelReference;

export const publicInspectRepositoryModelPath: (config: unknown, path: string, observation?: ConfigurationSources & { readonly directories?: readonly string[] | null }) => RepositoryModelInspection = inspectRepositoryModelPath;

export const publicInspectRepositoryModelReference: (reference: RepositoryModelReference, path: string, observation?: { readonly directories?: readonly string[] | null }) => RepositoryModelInspection = inspectRepositoryModelReference;


export const publicGetDeclaredPortAdapterRelations: (reference: ReferenceArchitecture,
  options?: { readonly examples?: readonly { readonly id: string; readonly owner: string }[] }) => PortAdapterGraph = getDeclaredPortAdapterRelations;

export const publicGetArchitectureOptions: (reference: DecisionReferenceArchitecture, node: ArchitectureReferenceNode | null, options?: { featureName?: string }) => ArchitectureOptions = getArchitectureOptions;

export const publicGetNodeInspection: (
  node: ArchitectureReferenceNode,
  decisions?: readonly ArchitectureDecisionRecord[],
  policies?: readonly ArchitecturePolicyBinding[],
  flows?: readonly ArchitectureFlow[],
  presets?: readonly ArchitecturePresetRecord[],
) => ArchitectureNodeInspection = getNodeInspection;

export const publicResolveArchitecturePath: (
  reference: DecisionReferenceArchitecture,
  path: string,
  kind?: ArchitectureNodeKind | "unknown",
) => ArchitecturePathResolution = resolveArchitecturePath;

export const publicExtensionRelationships: (reference: DecisionReferenceArchitecture, source: ArchitectureExplanationNode,
  requirement: ArchitectureRequirement | undefined, featureName?: string) => ArchitectureChoiceRelationship[] = extensionRelationships;

export const publicGetSeedExampleAvailability: (id: string, reference: DecisionReferenceArchitecture) => { readonly available: boolean; readonly reasons: readonly string[] } = getSeedExampleAvailability;

export const publicGetSeedExclusionReason: (node: ArchitectureReferenceNode, reference?: DecisionReferenceArchitecture) => string | null = getSeedExclusionReason;
