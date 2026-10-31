import { createSeedDesign, createSeedProject } from "#src/composition/architecture.js";
import { createServerSeedProject } from "#src/composition/server-seed.js";
import { seedWorkspace as seed } from "#src/infrastructure/workspace/seed-workspace.js";

export function seedWorkspace(root = process.cwd(), options = {}) {
  return seed(root, options, { createSeedDesign, createSeedProject: (design) =>
    design?.apiVersion === "repoatlas.server-seed-design/v1" ? createServerSeedProject(design) : createSeedProject(design) });
}
