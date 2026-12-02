import { createRepositoryDesign, type RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

import { createEmptyRepositoryConfig } from "@web/features/seed-design/domain/empty-repository.js";
import { addRepositoryApplication, addRepositoryPackage, updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";

export function createPosWmsExample(): RepositoryModelConfig {
  const units = ["catalog", "checkout", "inventory", "orders", "fulfillment"];
  let config = createEmptyRepositoryConfig();
  config = addRepositoryApplication(config, "client", "react-client");
  config = updateRepositoryUnits(config, "client", units);
  config = addRepositoryApplication(config, "api", "node-server");
  config = updateRepositoryUnits(config, "api", units);
  config = addRepositoryPackage(config, "contracts", "contracts");
  config = addRepositoryPackage(config, "core", "pure");
  const scaffolding = {
    version: 1, runtime: "react-vite",
    selection: { starters: false, excluded: [], examples: [{ id: "inventory-reservation", owner: "inventory" }] },
  } as const;
  const client = { ...config.applications.client, scaffolding };
  return createRepositoryDesign({ ...config, applications: { ...config.applications, client } }).config;
}
