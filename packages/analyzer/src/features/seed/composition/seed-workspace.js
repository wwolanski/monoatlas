import { isRepositoryDesign } from "#src/features/architecture/domain/repository-design.js";
import { createSeedDesign, createSeedProject } from "#src/features/seed/composition/client-seed.js";
import { createRepositorySeedProject } from "#src/features/seed/composition/repository-seed.js";
import { createServerSeedProject } from "#src/features/seed/composition/server-seed.js";
import { createSystemSeedProject } from "#src/features/seed/composition/system-seed.js";
import { seedWorkspace as seed } from "#src/features/seed/infrastructure/adapters/out/workspace/seed-workspace.js";

export function seedWorkspace(root = process.cwd(), options = {}) {
  return seed(root, options, { createSeedDesign, createSeedProject: (design) =>
    typeof design?.apiVersion === "string" && design.apiVersion.startsWith("monoatlas.system-seed-design/") ? createSystemSeedProject(design) :
      typeof design?.apiVersion === "string" && design.apiVersion.startsWith("monoatlas.server-seed-design/") ? createServerSeedProject(design) :
        isRepositoryDesign(design) ? createRepositorySeedProject(design) : createSeedProject(design) });
}
