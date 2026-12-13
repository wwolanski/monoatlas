import { loadExtensionAt, workspaceCustomizationEntry } from "#src/features/analysis/infrastructure/extensions/load-extension.js";

export function loadWorkspaceCustomization(root = process.cwd()): ReturnType<typeof loadExtensionAt> {
  return loadExtensionAt(workspaceCustomizationEntry(root));
}
