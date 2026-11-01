import { createSeedDesign, createSeedProject } from "#src/composition/architecture.js";
import { createServerSeedProject } from "#src/composition/server-seed.js";
import { createSystemSeedProject } from "#src/composition/system-seed.js";
import { createRepositorySeedProject } from "#src/composition/repository-seed.js";
import { seedWorkspace as seed } from "#src/infrastructure/workspace/seed-workspace.js";

export function seedWorkspace(root = process.cwd(), options = {}) {
  return seed(root, options, { createSeedDesign, createSeedProject: (design) =>
    design?.apiVersion === "repoatlas.system-seed-design/v1" ? createSystemSeedProject(design) :
      design?.apiVersion === "repoatlas.server-seed-design/v1" ? createServerSeedProject(design) :
        design?.apiVersion === "repoatlas.repository-design/v1" ? createRepositorySeedProject(design) : createSeedProject(design) });
}
