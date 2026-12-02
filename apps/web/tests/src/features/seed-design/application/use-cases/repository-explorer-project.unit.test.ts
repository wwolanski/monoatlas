import { describe, expect, it } from "vitest";

import { repositoryExplorerProject } from "@web/features/seed-design/application/use-cases/repository-explorer-project.js";

import type { RepositoryModelReference, RepositorySeedProject, SeedProject } from "@repoatlas/analyzer/architecture";

describe("repository explorer content labels", () => {
  it("preserves base, starter, and example metadata from active and other workspaces", () => {
    const repositorySeed = {
      entries: [
        { path: "apps/client/src/features/inventory/_reserve-stock.example.ts", kind: "file", contentKind: "example", exampleSet: "inventory-reservation", repositoryOwners: [{ workspaceId: "client" }], reason: { code: "example", message: "Selected example." } },
        { path: "apps/api/src/modules/inventory/README.md", kind: "file", contentKind: "starter", repositoryOwners: [{ workspaceId: "api" }], reason: { code: "starter", message: "Optional starter." } },
        { path: "packages/contracts/src/index.ts", kind: "file", contentKind: "base", repositoryOwners: [{ workspaceId: "contracts" }], reason: { code: "base", message: "Required package entrypoint." } },
      ],
      config: { workspaces: { client: { root: "apps/client" }, api: { root: "apps/api" }, contracts: { root: "packages/contracts" } } },
    } as unknown as RepositorySeedProject;
    const activeClient = {
      entries: [
        { path: "apps/client/src/features/inventory/_reserve-stock.example.ts", kind: "file", contentKind: "example", exampleSet: "inventory-reservation", technical: false },
      ],
    } as unknown as SeedProject;
    const reference = {
      applications: [{ id: "client", root: "apps/client" }],
      packages: [],
    } as unknown as RepositoryModelReference;

    const result = repositoryExplorerProject({
      seedProject: repositorySeed,
      clientEditable: true,
      reference,
      applicationId: "client",
      packageId: null,
      workspaceId: "client",
      workspaces: repositorySeed.config.workspaces,
    }, activeClient);
    const entries = new Map(result.project.entries.map((entry) => [entry.path, entry]));

    expect(entries.get("apps/client/src/features/inventory/_reserve-stock.example.ts")).toMatchObject({
      contentKind: "example",
      exampleSet: "inventory-reservation",
    });
    expect(entries.get("apps/api/src/modules/inventory/README.md")?.contentKind).toBe("starter");
    expect(entries.get("packages/contracts/src/index.ts")?.contentKind).toBe("base");
  });
});
