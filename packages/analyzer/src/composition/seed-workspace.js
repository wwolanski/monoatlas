import { createSeedDesign, createSeedProject } from "#src/composition/architecture.js";
import { seedWorkspace as seed } from "#src/infrastructure/workspace/seed-workspace.js";

export function seedWorkspace(root = process.cwd(), options = {}) {
  return seed(root, options, { createSeedDesign, createSeedProject });
}
