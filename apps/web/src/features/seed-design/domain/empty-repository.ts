import { createRepositoryDesign, materializeRepositoryConfig, type RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

export function createEmptyRepositoryConfig(): RepositoryModelConfig {
  return createRepositoryDesign(materializeRepositoryConfig({
    tooling: { paths: { source: "apps", packages: "packages", tsconfig: "tsconfig.json" } },
  })).config;
}
