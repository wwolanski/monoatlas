import { createServerArchitecture, renderPackageBlueprint } from "#src/features/architecture/index.js";
import type { RepositoryDesign } from "#src/features/architecture/index.js";
import type { RepositorySeedOperations, RepositorySeedResult } from "#src/features/seed/application/ports/out/types/repository-seed-operations-port.js";
import { createRepositorySeedProject } from "#src/features/seed/application/repository-seed-project.js";
import { createSeedDesign, createClientSeedProject } from "#src/features/seed/composition/client-seed.js";
import { fragmentSeedConfiguration } from "#src/features/seed/composition/fragment-config.js";
import { renderRepositoryServer } from "#src/features/seed/composition/server-seed.js";
import { renderRepositorySystem } from "#src/features/seed/composition/system-seed.js";
import { createInventoryReservationE2EEntries, createInventoryReservationTestEntry } from "#src/features/seed/infrastructure/generation/inventory-reservation-test-source.js";
import { createInventoryClientEntries } from "#src/features/seed/infrastructure/generation/repository-inventory-client.js";
import { createInventoryServerEntries } from "#src/features/seed/infrastructure/generation/repository-inventory-server.js";
import { composeRepositorySeed } from "#src/features/seed/infrastructure/generation/repository-seed.js";

const operations: RepositorySeedOperations = {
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
  createServerSeedProject: renderRepositoryServer,
  renderPackageBlueprint,
  createInventoryServerEntries,
  createInventoryReservationTestEntry,
  createInventoryReservationE2EEntries,
  createInventoryClientEntries,
  renderSystemSeed: renderRepositorySystem,
  composeRepositorySeed,
};

function renderRepositorySeedProject(design: RepositoryDesign): RepositorySeedResult {
  return fragmentSeedConfiguration(createRepositorySeedProject(design, operations));
}

export { renderRepositorySeedProject as createRepositorySeedProject };
