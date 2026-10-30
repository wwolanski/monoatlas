import { describe, expect, it, vi } from "vitest";

const { spawnSync } = vi.hoisted(() => ({ spawnSync: vi.fn() }));
vi.mock("node:child_process", () => ({ spawnSync }));

import { resolveRepositoryModel } from "@repoatlas/analyzer/architecture";
import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { projectWorkspaceClientConfig, runWorkspaceClientAnalysis } from "../../src/composition/workspace-client-analysis.js";

describe("workspace client config projection", () => {
  it("validates a separate v1 React client view and disables v1 package policy", () => {
    const repository = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const application = config.model.applications[0];
    const projected = projectWorkspaceClientConfig({ root: "/tmp/repo", config, application });

    expect(projected).toMatchObject({
      configVersion: 1,
      root: "/tmp/repo",
      ownerRoot: "/tmp/repo/apps/storefront",
      ownerRootRelative: "apps/storefront",
      applications: { storefront: { kind: "react-client", root: "apps/storefront" } },
      paths: { source: "apps/storefront/src", features: "apps/storefront/src/features", tests: "apps/storefront/tests", packages: null },
      packagePolicy: { enabled: false },
    });
  });

  it("limits ESLint to source files owned by the current application", async () => {
    const repository = repositoryModelConfig({
      apps: [
        { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
        { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] },
      ],
      servers: [], packages: [], unmanaged: [],
    });
    repository.tooling.typescript.lintProject = null;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const [storefront, admin] = config.model.applications;
    const inventory = { files: [
      { path: "apps/storefront/src/main.tsx", workspaceId: storefront.workspaceId,
        owner: { ...storefront.owner, kind: "business-unit" } },
      { path: "apps/storefront/src/unprojected.tsx", workspaceId: storefront.workspaceId,
        owner: { ...storefront.owner, kind: "business-unit" } },
      { path: "apps/storefront/tests/setup.tsx", workspaceId: storefront.workspaceId,
        owner: { ...storefront.owner, kind: "business-unit" } },
      { path: "apps/admin/src/main.tsx", workspaceId: admin.workspaceId,
        owner: { ...admin.owner, kind: "business-unit" } },
      { path: "apps/storefront/README.md", workspaceId: storefront.workspaceId, owner: storefront.owner },
    ] };
    spawnSync.mockImplementation((_command, _args, options) => {
      const input = JSON.parse(options.input);
      return { status: 0, stdout: JSON.stringify({ results: input.files.map((filePath) => ({ filePath, messages: [] })), execution: [] }), stderr: "" };
    });

    const projects = [
      { path: "apps/storefront/tsconfig.json", owner: storefront.owner, workspaceId: storefront.workspaceId,
        fileNames: ["/tmp/repo/apps/storefront/src/main.tsx", "/tmp/repo/apps/storefront/tests/setup.tsx"] },
      { path: "apps/admin/tsconfig.json", owner: admin.owner, workspaceId: admin.workspaceId,
        fileNames: ["/tmp/repo/apps/admin/src/main.tsx"] },
    ];
    const result = await runWorkspaceClientAnalysis({ root: "/tmp/repo", config, inventory, command: "lint", projects });
    const payload = JSON.parse(spawnSync.mock.calls[0][2].input);

    expect(payload.files).toEqual(["/tmp/repo/apps/storefront/src/main.tsx"]);
    expect(payload.config.typescript.lintProject).toBe("apps/storefront/tsconfig.json");
    expect(result.execution).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: storefront.owner, status: "unknown", scope: expect.objectContaining({ paths: ["apps/storefront/src/main.tsx"] }) }),
    ]));
    expect(result.execution.filter(({ owner }) => owner?.applicationId === "storefront").length).toBeGreaterThan(0);
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: storefront.owner, message: expect.stringContaining("src/unprojected.tsx is outside every explicit application-owned TypeScript project") }),
      expect.objectContaining({ owner: storefront.owner, message: expect.stringContaining("tests/setup.tsx is outside the declared typescript.manifest") }),
    ]));
  });
});
