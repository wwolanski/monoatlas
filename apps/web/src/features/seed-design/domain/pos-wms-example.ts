import { createRepositoryDesign, materializeRepositoryConfig, type RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

import { createEmptyRepositoryConfig } from "@web/features/seed-design/domain/empty-repository.js";
import { addRepositoryApplication, addRepositoryPackage, updateRepositoryChoice, updateRepositoryUnits } from "@web/features/seed-design/domain/repository-draft.js";

export function createPosWmsExample(): RepositoryModelConfig {
  const clientFeatures = ["checkout", "inventory"];
  const apiModules = ["checkout", "inventory", "orders"];
  let config = createEmptyRepositoryConfig();
  config = addRepositoryApplication(config, "client", "react-client");
  config = updateRepositoryUnits(config, "client", clientFeatures);
  config = updateRepositoryChoice(config, "client", "checkout", "extensions", "client-state", true);
  config = updateRepositoryChoice(config, "client", "checkout", "decisions", "state-engine", "zustand");
  config = updateRepositoryChoice(config, "client", "inventory", "extensions", "ports-and-adapters", true);
  config = addRepositoryApplication(config, "api", "node-server");
  config = updateRepositoryUnits(config, "api", apiModules);
  config = addRepositoryPackage(config, "contracts", "contracts");
  config = addRepositoryPackage(config, "core", "pure");
  const scaffolding = {
    version: 1, runtime: "react-vite",
    selection: { starters: false, excluded: [], examples: [
      { id: "cart-state", owner: "checkout" },
      { id: "inventory-reservation", owner: "inventory" },
    ] },
  } as const;
  const client = { ...config.applications.client, scaffolding };
  const packages = Object.fromEntries(Object.entries(config.packages).map(([id, pkg]) => [
    id, { ...pkg, scaffolding: { examples: true } },
  ]));
  const projects = Object.values(config.workspaces).map(({ root }) => `${root}/tsconfig.json`).sort();
  return createRepositoryDesign(materializeRepositoryConfig({
    ...config, applications: { ...config.applications, client }, packages,
    tooling: { ...config.tooling, typescript: { projects, lintProject: ".repoatlas/tsconfig.eslint.json" },
      tools: { typecheck: { enabled: true, projects } } },
  }, { includeSeedPackageContracts: true })).config;
}
