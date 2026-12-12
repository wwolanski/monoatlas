import { renderPackageBlueprint } from "#src/features/architecture/domain/package-blueprints.js";
import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { createRepositorySeedProject as project } from "#src/features/seed/application/repository-seed-project.js";
import { createSeedDesign, createClientSeedProject } from "#src/features/seed/composition/client-seed.js";
import { createServerSeedProject } from "#src/features/seed/composition/server-seed.js";
import { renderRepositorySystem } from "#src/features/seed/composition/system-seed.js";
import { createInventoryReservationE2EEntries, createInventoryReservationTestEntry } from "#src/features/seed/infrastructure/adapters/out/generation/inventory-reservation-test-source.js";
import { createInventoryClientEntries } from "#src/features/seed/infrastructure/adapters/out/generation/repository-inventory-client.js";
import { createInventoryServerEntries } from "#src/features/seed/infrastructure/adapters/out/generation/repository-inventory-server.js";
import { composeRepositorySeed } from "#src/features/seed/infrastructure/adapters/out/generation/repository-seed.js";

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
  renderSystemSeed(design) {
    return renderRepositorySystem(design);
  },
  composeRepositorySeed,
};

export function createRepositorySeedProject(design) {
  return project(design, operations);
}
