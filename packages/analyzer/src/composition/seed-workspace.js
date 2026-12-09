import { createSeedDesign, createSeedProject } from "#src/composition/architecture.js";
import { createRepositorySeedProject } from "#src/composition/repository-seed.js";
import { createServerSeedProject } from "#src/composition/server-seed.js";
import { createSystemSeedProject } from "#src/composition/system-seed.js";
import { isRepositoryDesign } from "#src/domain/architecture/repository-design.js";
import { seedWorkspace as seed } from "#src/infrastructure/workspace/seed-workspace.js";

export function seedWorkspace(root = process.cwd(), options = {}) {
  return seed(root, options, { createSeedDesign, createSeedProject: (design) =>
    typeof design?.apiVersion === "string" && design.apiVersion.startsWith("repoatlas.system-seed-design/") ? createSystemSeedProject(design) :
      typeof design?.apiVersion === "string" && design.apiVersion.startsWith("repoatlas.server-seed-design/") ? createServerSeedProject(design) :
        isRepositoryDesign(design) ? createRepositorySeedProject(design) : createSeedProject(design) });
}
