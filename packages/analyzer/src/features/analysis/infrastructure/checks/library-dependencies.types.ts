import type { LibraryIntegrationPackage } from "#src/features/architecture/index.js";

export interface LibraryDependencyRequirementScope {
  manifestPath: string;
  label: string;
  integrations: readonly { id: string; label: string; packages: readonly LibraryIntegrationPackage[] }[];
}
