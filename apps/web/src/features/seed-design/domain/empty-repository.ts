import { createRepositoryDesign, materializeRepositoryConfig, readRepositoryDesign, type RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

export function createEmptyRepositoryConfig(): RepositoryModelConfig {
  return readRepositoryDesign(createRepositoryDesign(materializeRepositoryConfig({
    tooling: { paths: { source: "apps", packages: "packages", tsconfig: "tsconfig.json" } },
  })));
}
