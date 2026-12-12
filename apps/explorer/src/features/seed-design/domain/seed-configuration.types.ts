import type { ArchitectureSelections } from "@monoatlas/analyzer/architecture";

export interface SeedConfiguration {
  options: ArchitectureSelections;
  featureConfigurations: Record<string, {
    presets: Record<string, { preset: string; version: number }>;
    decisions: Record<string, string>;
    extensions?: Record<string, boolean>;
  }>;
}
