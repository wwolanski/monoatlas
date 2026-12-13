import type { resolveLibraryIntegrationNode } from "#src/features/architecture/domain/library-integrations.js";
import type { ResolvedLibraryIntegration } from "#src/features/architecture/domain/model.types.js";

type Boundaries = Parameters<typeof resolveLibraryIntegrationNode>[0];

export interface IntegrationSelection {
  integration: Omit<ResolvedLibraryIntegration, "owner">;
  repositoryNodes: Boundaries;
  repositoryActive: boolean;
  features: Record<string, { nodes: Boundaries; active: boolean; value: string }>;
  activeFeatures: readonly string[];
}
