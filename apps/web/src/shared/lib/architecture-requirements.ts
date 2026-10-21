import type { ArchitectureRequirement } from "@repoatlas/analyzer/architecture";

export function architectureRequirementIds(requirement: ArchitectureRequirement | undefined): readonly string[] {
  return typeof requirement === "string" ? [requirement] : requirement ?? [];
}

export function architectureRequirementsEnabled(
  requirement: ArchitectureRequirement | undefined,
  extensions: Readonly<Record<string, boolean>>,
): boolean {
  return architectureRequirementIds(requirement).every((id) => extensions[id] === true);
}
