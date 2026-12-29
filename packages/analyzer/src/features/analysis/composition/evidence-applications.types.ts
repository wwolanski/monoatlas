import type { WorkspaceConfig } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { Workspace } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";

export interface EvidenceConfig extends Pick<WorkspaceConfig, "configurationAuthored" | "configurationMounts"> {
  model: RepositoryModel;
  ownerConfigurationVersion?: number;
  tooling: { typeLocality?: { ignoredPrefixes?: readonly string[] }; rules: Record<string, unknown>; tools: Record<string, { enabled: boolean }> };
}

export interface Inventory {
  directories?: readonly string[];
  assetFiles?: readonly string[];
  nodes: Workspace[];
  files: { workspaceId: string; path: string; testOnly?: boolean; toolingConfig?: boolean }[];
}
