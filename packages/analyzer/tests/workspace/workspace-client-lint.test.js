import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { resolveRepositoryModel } from "@repoatlas/analyzer/architecture";
import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspaceClientAnalysis } from "../../src/composition/workspace-client-analysis.js";

const roots = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("workspace client ESLint subprocess", () => {
  it("lints a manifest-matched business-unit TypeScript file in its owned project", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "repoatlas-client-lint-"));
    roots.push(root);
    const appRoot = path.join(root, "apps/storefront");
    const sourcePath = path.join(appRoot, "src/main.ts");
    const projectPath = path.join(appRoot, "tsconfig.json");
    await fs.mkdir(path.dirname(sourcePath), { recursive: true });
    await fs.writeFile(sourcePath, "export const answer: number = 42;\n");
    await fs.writeFile(projectPath, JSON.stringify({
      compilerOptions: { target: "ES2022", module: "ESNext", strict: true, noEmit: true },
      include: ["src/**/*.ts"],
    }));

    const repository = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    repository.tooling.typescript.lintProject = null;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const [application] = config.model.applications;
    const inventory = { files: [{ path: "apps/storefront/src/main.ts", workspaceId: application.workspaceId,
      owner: { ...application.owner, kind: "business-unit" } }] };
    const projects = [{ path: "apps/storefront/tsconfig.json", workspaceId: application.workspaceId,
      owner: application.owner, fileNames: [sourcePath] }];

    const result = await runWorkspaceClientAnalysis({ root, config, inventory, command: "lint", projects, timeoutMs: 30_000 });

    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(result.execution).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: application.owner, status: "completed",
        scope: expect.objectContaining({ paths: ["apps/storefront/src/main.ts"], coverage: "observed" }) }),
    ]));
  });
});
