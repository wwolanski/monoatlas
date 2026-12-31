import {
  clientTestingCatalog, decisionCatalog, decisionSkeleton, seedRuntimeCatalog,
} from "#src/features/architecture/catalogs.js";
import { applicationCatalog, libraryIntegrationCatalog } from "#src/features/architecture/index.js";
import type { ArchitectureSeedPlan, SeedDesign, SeedDesignOptions, SeedProject } from "#src/features/architecture/index.js";
import { seedDataFingerprint } from "#src/features/architecture/primitives.js";
import type { SeedProjectOperations } from "#src/features/seed/application/ports/out/types/seed-project-operations-port.js";
import { getArchitectureSeedPlan } from "#src/features/seed/application/seed-plan.js";
import { createSeedDesignFromPreset } from "#src/features/seed/application/seed-presets.js";
import { createSeedDesign, createSeedProject } from "#src/features/seed/application/seed-project.js";
import { fragmentSeedConfiguration } from "#src/features/seed/composition/fragment-config.js";
import { composeRepositorySeed } from "#src/features/seed/infrastructure/generation/repository-seed.js";
import { seedRuntimeAdapters } from "#src/features/seed/infrastructure/generation/seed-runtime-adapters.js";
import { createSeedRuntime } from "#src/features/seed/infrastructure/generation/seed-runtime.js";
import { renderSeedCommentTemplate, renderSeedTemplate } from "#src/features/seed/infrastructure/generation/seed-template.js";
import templates from "#src/features/seed/infrastructure/generation/seed-templates.json" with { type: "json" };
import { createSeedTooling } from "#src/features/seed/infrastructure/generation/seed-tooling.js";

// These inputs are shipped with the renderer and shared by every design it opens.
let installedCatalogFingerprint: string | undefined;
export function getSeedCatalogFingerprint(): string {
  return installedCatalogFingerprint ??= seedDataFingerprint({
    catalog: decisionCatalog, skeleton: decisionSkeleton, templates, runtimeCatalog: seedRuntimeCatalog,
    libraryIntegrationCatalog, testingCatalog: clientTestingCatalog, applicationCatalog, toolingVersion: 12,
  });
}

/** Rendering ports are synchronous pure functions; no dependency installs or tool execution. */
const operations: SeedProjectOperations = {
  getSeedCatalogFingerprint,
  getArchitectureSeedPlan: composeGetArchitectureSeedPlan,
  createSeedTooling,
  composeRepositorySeed,
  createSeedRuntime(design, references, entries, tooling, connectedInventory = false) {
    return createSeedRuntime(design, references, entries, tooling, seedRuntimeAdapters, connectedInventory);
  },
};

function composeGetArchitectureSeedPlan(reference: Parameters<typeof getArchitectureSeedPlan>[0], options?: Parameters<typeof getArchitectureSeedPlan>[1]): ArchitectureSeedPlan {
  return getArchitectureSeedPlan(reference, options, { renderTemplate: renderSeedTemplate });
}

/** Compare a file with the exact current version of a recognized comment-only starter template. */
export function isUntouchedOptionalSeedCommentTemplate(input: {
  templateId: string; templateVersion: number; role: string; description: string; content: string;
}): boolean {
  const expected = renderSeedCommentTemplate(input.templateId, input);
  return expected !== null && input.content === expected;
}

function composeCreateSeedDesign(options: SeedDesignOptions = {}): SeedDesign {
  return createSeedDesign(options, operations);
}

function composeCreateSeedProject(input: SeedDesign): SeedProject {
  return fragmentSeedConfiguration(createSeedProject(input, operations));
}

/** Render owner-local client files for the repository seed composer. */
export function createClientSeedProject(input: SeedDesign, connectedInventory = false): SeedProject {
  return createSeedProject(input, operations, { compose: false, connectedInventory, allowEmptyFeatures: true });
}

function composeSeedDesignFromPreset(id: string, overrides?: SeedDesignOptions): SeedDesign {
  return createSeedDesignFromPreset(id, overrides, { createSeedDesign: composeCreateSeedDesign });
}

export {
  composeGetArchitectureSeedPlan as getArchitectureSeedPlan,
  composeCreateSeedDesign as createSeedDesign,
  composeCreateSeedProject as createSeedProject,
  composeSeedDesignFromPreset as createSeedDesignFromPreset,
};
