import type { ArchitectureSelections } from "@repoatlas/analyzer/architecture";

export interface StructureConfiguration {
  options: ArchitectureSelections;
  featureConfigurations: Record<string, {
    presets: Record<string, { preset: string; version: number }>;
    decisions: Record<string, string>;
  }>;
}
