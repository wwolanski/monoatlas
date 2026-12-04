import { createRepositorySeedProject as project } from "#src/application/seed/repository-seed-project.js";
import { createSeedDesign, createClientSeedProject } from "#src/composition/architecture.js";
import { createServerSeedProject } from "#src/composition/server-seed.js";
import { renderRepositorySystem } from "#src/composition/system-seed.js";
import { renderPackageBlueprint } from "#src/domain/architecture/package-blueprints.js";
import { createServerArchitecture } from "#src/domain/architecture/server-architecture.js";
import { createSystemSeedDesign } from "#src/domain/architecture/system-seed.js";
import { createInventoryReservationE2EEntries, createInventoryReservationTestEntry } from "#src/infrastructure/generation/inventory-reservation-test-source.js";
import { createInventoryClientEntries } from "#src/infrastructure/generation/repository-inventory-client.js";
import { createInventoryServerEntries } from "#src/infrastructure/generation/repository-inventory-server.js";
import { composeRepositorySeed } from "#src/infrastructure/generation/repository-seed.js";

const operations = {
  createClientSeedProject({ id, root, units, architecture, testing, scaffolding, connectedInventory }) {
    const design = createSeedDesign({
      runtime: scaffolding?.runtime || "react-vite",
      architecture,
      featureNames: units,
      applications: { [id]: { kind: "react-client", root, testing } },
      paths: { packages: null },
      ...(scaffolding ? { selection: scaffolding.selection } : {}),
    });
    return createClientSeedProject(design, connectedInventory);
  },
  createServerArchitecture,
  createServerSeedProject,
  renderPackageBlueprint,
  createInventoryServerEntries,
  createInventoryReservationTestEntry,
  createInventoryReservationE2EEntries,
  createInventoryClientEntries,
  renderSystemSeed(options, clientArchitecture, authoredRuntime) {
    return renderRepositorySystem(createSystemSeedDesign(options), clientArchitecture, authoredRuntime);
  },
  composeRepositorySeed,
};

export function createRepositorySeedProject(design) {
  return project(design, operations);
}
