import { isRepositoryDesign, type RepositoryDesign, type RepositoryDesignV3, type SeedDesign, type SystemSeedDesign } from "#src/features/architecture/index.js";
import type { SeedResult, SeedWorkspaceOptions } from "#src/features/seed/application/ports/out/types/seed-workspace-port.js";
import { createSeedDesign, createSeedProject } from "#src/features/seed/composition/client-seed.js";
import { createRepositorySeedProject } from "#src/features/seed/composition/repository-seed.js";
import { createServerSeedProject } from "#src/features/seed/composition/server-seed.js";
import { createSystemSeedProject } from "#src/features/seed/composition/system-seed.js";
import { seedWorkspace } from "#src/features/seed/infrastructure/workspace/seed-workspace.js";

type ServerDesign = Parameters<typeof createServerSeedProject>[0];
type Design = SeedDesign | SystemSeedDesign | RepositoryDesign | RepositoryDesignV3 | ServerDesign;
type Project = ReturnType<typeof createSeedProject | typeof createServerSeedProject |
  typeof createSystemSeedProject | typeof createRepositorySeedProject>;

// The renderer owns version checks and migration of earlier serialized designs.
function render(design: Design): Project {
  const version = design?.apiVersion;
  if (typeof version === "string" && version.startsWith("monoatlas.system-seed-design/")) {
    return createSystemSeedProject(design as SystemSeedDesign);
  }
  if (typeof version === "string" && version.startsWith("monoatlas.server-seed-design/")) {
    return createServerSeedProject(design as ServerDesign);
  }
  return isRepositoryDesign(design) ? createRepositorySeedProject(design) : createSeedProject(design as SeedDesign);
}

function renderSeedWorkspace(root = process.cwd(), options: SeedWorkspaceOptions<Design> = {}): SeedResult<Design, Project> {
  return seedWorkspace(root, options, { createSeedDesign, createSeedProject: render });
}

export { renderSeedWorkspace as seedWorkspace };
