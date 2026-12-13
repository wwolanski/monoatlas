import { configureInventoryReservationExample, createRepositoryDesign, materializeRepositoryConfig, packageLayerDefaults, readRepositoryDesign, type RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

import { createEmptyRepositoryConfig } from "@web/features/seed-design/domain/empty-repository.js";
import { configurePosWmsTesting } from "@web/features/seed-design/domain/pos-wms-testing.js";
import { addRepositoryApplication, addRepositoryPackage, updateRepositoryChoice, updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";

export function createPosWmsExample(): RepositoryModelConfig {
  const clientFeatures = ["inventory", "checkout"];
  const apiModules = ["inventory"];
  let config = createEmptyRepositoryConfig();
  config = addRepositoryApplication(config, "client", "react-client");
  config = updateRepositoryUnits(config, "client", clientFeatures);
  config = updateRepositoryChoice(config, "client", "checkout", "extensions", "client-state", true);
  config = updateRepositoryChoice(config, "client", "checkout", "decisions", "state-engine", "zustand");
  config = updateRepositoryChoice(config, "client", "inventory", "extensions", "ports-and-adapters", true);
  config = updateRepositoryChoice(config, "client", "inventory", "extensions", "backend-integration", true);
  config = addRepositoryApplication(config, "api", "node-server");
  config = updateRepositoryUnits(config, "api", apiModules);
  config = addRepositoryPackage(config, "contracts", "contracts");
  config = addRepositoryPackage(config, "core", "pure");
  config = addRepositoryPackage(config, "warehouse", "node");
  const { core, warehouse } = config.packages;
  config = { ...config, packages: {
    ...config.packages,
    core: { ...core, policy: { ...core.policy, layout: "layered" } },
    warehouse: { ...warehouse, scaffolding: { examples: true }, policy: {
      ...warehouse.policy, layout: "feature-layered", layers: packageLayerDefaults(true),
      features: {
        stock: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" },
        movements: { portsAndAdapters: false, portsAndAdaptersLayout: null },
      },
    } },
  } };
  const scaffolding = {
    version: 1, runtime: "react-vite",
    selection: { starters: false, excluded: [], examples: [
      { id: "cart-state", owner: "checkout" },
      { id: "inventory-reservation", owner: "inventory" },
    ] },
  } as const;
  const client = { ...config.applications.client, scaffolding };
  const projects = Object.values(config.workspaces).map(({ root }) => `${root}/tsconfig.json`).sort();
  const project = readRepositoryDesign(createRepositoryDesign(materializeRepositoryConfig({
    ...config, applications: { ...config.applications, client },
    tooling: { ...config.tooling, typescript: { projects, lintProject: ".monoatlas/tsconfig.eslint.json" },
      tools: { typecheck: { enabled: true, projects } } },
  }, { includeSeedPackageContracts: true })));
  return configurePosWmsTesting(configureInventoryReservationExample(project));
}
