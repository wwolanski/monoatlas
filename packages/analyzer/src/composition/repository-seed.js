import { createRepositorySeedProject as project } from "#src/application/seed/repository-seed-project.js";
import { createSeedDesign, createClientSeedProject } from "#src/composition/architecture.js";
import { createServerSeedProject } from "#src/composition/server-seed.js";
import { createSystemSeedProject } from "#src/composition/system-seed.js";
import { renderPackageBlueprint } from "#src/domain/architecture/package-blueprints.js";
import { createServerArchitecture } from "#src/domain/architecture/server-architecture.js";
import { createSystemSeedDesign } from "#src/domain/architecture/system-seed.js";
import { composeRepositorySeed } from "#src/infrastructure/generation/repository-seed.js";

const operations = {
  createClientSeedProject({ id, root, units, architecture, testing, scaffolding }) {
    const design = createSeedDesign({
      runtime: scaffolding?.runtime || "react-vite",
      architecture,
      featureNames: units,
      applications: { [id]: { kind: "react-client", root, testing } },
      paths: { packages: null },
      ...(scaffolding ? { selection: scaffolding.selection } : {}),
    });
    return createClientSeedProject(design);
  },
  createServerArchitecture,
  createServerSeedProject,
  renderPackageBlueprint,
  createCanonicalSystemSeedProject() {
    return createSystemSeedProject(createSystemSeedDesign());
  },
  composeRepositorySeed,
};

export function createRepositorySeedProject(design) {
  return project(design, operations);
}
