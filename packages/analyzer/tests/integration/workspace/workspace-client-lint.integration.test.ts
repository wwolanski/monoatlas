/*
 * @scenario-id monoatlas-analyzer-workspace-workspace-client-lint
 * @targets package:analyzer
 * @scenario lints a manifest-matched business-unit TypeScript file in its owned project
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: lints a manifest-matched business-unit TypeScript file in its owned project
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspaceClientAnalysis } from "../../../src/features/analysis/composition/workspace-client-analysis.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("workspace client ESLint subprocess", () => {
  it("lints a manifest-matched business-unit TypeScript file in its owned project", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-client-lint-"));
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
    repository.tooling.typescript.manifest = ["apps/storefront/src/**/*.ts"];
    repository.tooling.typescript.lintProject = null;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const [application] = config.model.applications;
    const inventory = { nodes: [], excluded: [], issues: [], files: [{ path: "apps/storefront/src/main.ts", workspaceId: application.workspaceId,
      owner: application.units[0].owner }] };
    const projects = [{ path: "apps/storefront/tsconfig.json", workspaceId: application.workspaceId,
      owner: application.owner, fileNames: [sourcePath] }];

    const result = await runWorkspaceClientAnalysis({ root, config, inventory, analysisScope: resolveWorkspaceAnalysisScope({ inventory, model: config.model }), command: "lint", projects, timeoutMs: 30_000 });

    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(result.execution).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: application.owner, status: "completed",
        scope: expect.objectContaining({ paths: ["apps/storefront/src/main.ts"], coverage: "observed" }) }),
    ]));
  });

  it("resolves JavaScript aliases inside each selected owner and rejects a sibling-only target", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "monoatlas-client-js-alias-"));
    roots.push(root);
    const repository = repositoryModelConfig({
      apps: ["storefront", "admin"].map((id) => ({ id, workspaceId: id, root: `apps/${id}`, units: ["orders"] })),
      servers: [], packages: [], unmanaged: [],
    });
    repository.tooling.typescript.projects = [];
    repository.tooling.typescript.lintProject = null;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    await fs.writeFile(path.join(root, "package.json"), JSON.stringify({ private: true, type: "module", workspaces: ["apps/*"] }));
    const inventory = { nodes: [], excluded: [], issues: [], files: [] as { path: string; workspaceId: string; owner: typeof config.model.applications[number]["owner"] }[] };
    const put = async (application: typeof config.model.applications[number], name: string, content: string) => {
      const file = `${application.root}/src/features/orders/domain/${name}`;
      await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await fs.writeFile(path.join(root, file), content);
      inventory.files.push({ path: file, workspaceId: application.workspaceId,
        owner: application.units[0].owner });
    };
    for (const application of config.model.applications) {
      await fs.mkdir(path.join(root, application.root), { recursive: true });
      await fs.writeFile(path.join(root, application.root, "package.json"),
        JSON.stringify({ name: `@example/${application.id}`, private: true, type: "module" }));
      for (const extension of ["mjs", "cjs"]) {
        await put(application, `target.${extension}`, "export const value = 42;\n");
        await put(application, `main.${extension}`,
          `import { value } from "@/features/orders/domain/target.${extension}";\nvoid value;\n`);
      }
    }
    const admin = config.model.applications.find(({ id }) => id === "admin");
    const storefront = config.model.applications.find(({ id }) => id === "storefront");
    if (!admin || !storefront) throw new Error("Expected both application owners");
    await put(admin, "sibling-only.mjs", "export const value = 7;\n");
    await put(storefront, "missing-target.mjs",
      'import { value } from "@/features/orders/domain/sibling-only.mjs";\nvoid value;\n');

    const result = await runWorkspaceClientAnalysis({ root, config, inventory, analysisScope: resolveWorkspaceAnalysisScope({ inventory, model: config.model }), command: "lint",
      eslintArgs: ["--eslint-only"], projects: [], timeoutMs: 30_000 });

    expect(result.errors).toEqual([]);
    expect(result.diagnostics.map(({ ruleId, location }) => [ruleId, location?.file])).toEqual([
      ["import-x/no-unresolved", "apps/storefront/src/features/orders/domain/missing-target.mjs"],
    ]);
    for (const application of config.model.applications) {
      expect(result.execution).toEqual(expect.arrayContaining([
        expect.objectContaining({ owner: application.owner, status: "completed",
          scope: expect.objectContaining({ coverage: "observed",
            paths: expect.arrayContaining([`${application.root}/src/features/orders/domain/main.mjs`,
              `${application.root}/src/features/orders/domain/main.cjs`]) }) }),
      ]));
    }
  });

});
