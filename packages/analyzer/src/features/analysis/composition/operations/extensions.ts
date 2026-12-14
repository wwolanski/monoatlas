import type { WorkspaceCustomization } from "#src/features/analysis/application/ports/out/types/provider-contracts-port.js";
import { loadExtensionAt, workspaceCustomizationEntry } from "#src/features/analysis/infrastructure/extensions/load-extension.js";

export function loadWorkspaceCustomization(root = process.cwd()): Promise<WorkspaceCustomization> {
  return loadExtensionAt(workspaceCustomizationEntry(root));
}
