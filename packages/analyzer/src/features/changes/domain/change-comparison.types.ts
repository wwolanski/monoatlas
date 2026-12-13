import type { ApplicationDeclaration, ArchitectureInput, ArchitecturePresetSelection, ReferenceArchitecturePaths, SeedSelection } from "#src/features/architecture/index.js";

export interface Choices {
  blueprint?: string;
  extensions?: Record<string, boolean>;
  decisions?: Record<string, string>;
  presets?: Record<string, ArchitecturePresetSelection>;
}

export interface Contract extends Record<string, unknown> {
  architecture: ArchitectureInput & { features?: Record<string, Choices> };
  applications?: Record<string, { -readonly [K in keyof ApplicationDeclaration]: ApplicationDeclaration[K] }>;
  paths?: ReferenceArchitecturePaths;
  scaffolding?: { selection?: { examples?: SeedSelection["examples"] } };
  rules?: Record<string, unknown>;
  tools?: Record<string, object>;
  ignores?: readonly string[];
}
