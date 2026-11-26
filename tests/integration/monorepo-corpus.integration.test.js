/*
 * @scenario-id repoatlas-monorepo-corpus
 * @targets repository, package:analyzer
 * @scenario materializes a deterministic client, shared package graph, and explicit server workspace
 * @flow Materialize paired repository fixtures → analyze the client and package boundaries → compare observed results.
 * @expect The repository produces this verified result: materializes a deterministic client, shared package graph, and explicit server workspace
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "vitest";
import { ESLint } from "eslint";
import { createConfig } from "@repoatlas/analyzer/eslint";
import { loadConfig } from "@repoatlas/analyzer/config";
import { materializeR0Corpus, r0ScenarioManifest } from "../../scripts/baselines/monorepo-r0-corpus.mjs";

const temporaryRoots = [];
function corpus() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-r0-corpus-test-"));
  temporaryRoots.push(root);
  materializeR0Corpus(root);
  return root;
}
function json(root, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("R0 monorepo corpus", () => {
  it("materializes a deterministic client, shared package graph, and explicit server workspace", () => {
    const first = corpus();
    const second = corpus();
    const expectedPaths = [
      "apps/client/package.json", "apps/client/src/app/main.ts", "apps/client/src/shared/lib/order-label.js", "packages/contracts/package.json",
      "packages/pure/package.json", "packages/server/package.json", "packages/server/src/app.ts",
    ];
    for (const relativePath of expectedPaths) {
      assert.equal(fs.readFileSync(path.join(first, "reference", relativePath), "utf8"),
        fs.readFileSync(path.join(second, "reference", relativePath), "utf8"), relativePath);
    }
    const root = json(first, "reference/package.json");
    assert.deepEqual(root.workspaces, ["apps/client", "packages/contracts", "packages/pure", "packages/server"]);
    assert.equal(root.name, "repoatlas-r0-root");
    assert.equal(root.dependencies, undefined);
    assert.equal(root.devDependencies, undefined);
    assert.equal(root.scripts.build, "npm run build --workspaces --if-present");
    assert.equal(root.scripts.test, "npm run test --workspaces --if-present");
    assert.deepEqual(json(first, "reference/packages/pure/package.json").dependencies, { "@r0/contracts": "0.0.0" });
    const clientPackage = json(first, "reference/apps/client/package.json");
    assert.equal(clientPackage.name, "@r0/client");
    assert.equal(clientPackage.version, "0.0.0");
    assert.equal(clientPackage.private, true);
    assert.equal(clientPackage.type, "module");
    assert.equal(clientPackage.description, undefined);
    assert.equal(clientPackage.engines.node, ">=24.22.1 <25 || >=26.12.1 <27");
    assert.equal(clientPackage.scripts.dev, "vite");
    assert.equal(clientPackage.scripts.build, "tsc --noEmit && vite build");
    assert.equal(clientPackage.scripts.test, "vitest run --config vitest.config.js");
    assert.ok(clientPackage.devDependencies.vite);
    const clientDependencies = clientPackage.dependencies;
    assert.equal(clientDependencies["@r0/pure"], "0.0.0");
    assert.equal(clientDependencies.zustand, "5.0.15");
    assert.equal(clientDependencies.react, "19.3.1");
    assert.deepEqual(json(first, "reference/packages/server/package.json").dependencies["@r0/pure"], "0.0.0");
    assert.equal(json(first, "reference/packages/server/package.json").dependencies.fastify, "5.12.7");
    assert.equal(json(first, "reference/packages/server/package.json").devDependencies["@typescript/native"], "npm:typescript@7.0.2");
    assert.equal(fs.existsSync(path.join(first, "reference/node_modules")), false);
    assert.equal(r0ScenarioManifest.current.some(({ id }) => id === "workspace-topology"), true);
  });

  it("checks a positive shared helper and negative domain import with the current public ESLint API", async () => {
    const root = corpus();
    const referenceRoot = path.join(root, "reference");
    const adoptionRoot = path.join(root, "adoption");
    const makeEslint = (projectRoot) => {
      const generatedConfig = json(projectRoot, ".repoatlas/config.yaml");
      fs.writeFileSync(path.join(projectRoot, ".repoatlas/config.yaml"), JSON.stringify(generatedConfig));
      const config = loadConfig(projectRoot);
      return {
        config,
        eslint: new ESLint({
          cwd: projectRoot,
          overrideConfig: createConfig({ config, applicationId: "client" }),
          overrideConfigFile: true,
        }),
      };
    };
    const reference = makeEslint(referenceRoot);
    const adoption = makeEslint(adoptionRoot);
    const helperPath = path.join(referenceRoot, "apps/client/src/shared/lib/order-label.js");
    const badPath = path.join(adoptionRoot, "apps/client/src/features/orders/domain/order-status.js");
    const [clean, bad] = await Promise.all([
      reference.eslint.lintText(fs.readFileSync(helperPath, "utf8"), { filePath: helperPath }),
      adoption.eslint.lintText(fs.readFileSync(badPath, "utf8"), { filePath: badPath }),
    ]);
    assert.equal(clean[0].fatalErrorCount, 0);
    assert.equal(clean[0].errorCount, 0);
    assert.deepEqual(clean[0].messages, []);
    assert.equal(bad[0].fatalErrorCount, 0);
    assert.ok(bad[0].messages.some(({ ruleId, message }) =>
      ruleId === "repoatlas-boundaries/dependencies" && message.includes("BOUNDARY-014")),
    `Expected BOUNDARY-014, got: ${bad[0].messages.map(({ ruleId, message }) => `${ruleId}: ${message}`).join("; ")}`);
    assert.equal(adoption.config.rules?.["BOUNDARY-014"]?.enabled, undefined);
  });

  it("labels package graph, private import, and server execution as future-stage evidence", () => {
    const futureIds = new Set(r0ScenarioManifest.future.map(({ id }) => id));
    assert.ok(futureIds.has("package-workspace-resolution"));
    assert.ok(futureIds.has("adoption-private-import"));
    assert.ok(futureIds.has("server-architecture"));
    assert.ok(futureIds.has("server-fastify-runtime"));
    const root = corpus();
    const referenceImport = fs.readFileSync(path.join(root, "reference/apps/client/src/app/main.ts"), "utf8");
    const adoptionImport = fs.readFileSync(path.join(root, "adoption/apps/client/src/app/main.ts"), "utf8");
    assert.match(referenceImport, /from "@r0\/pure"/);
    assert.match(referenceImport, /formatOrderLabel\(orderLabel\("open"\)\)/);
    assert.match(referenceImport, /from "@\/shared\/lib\/order-label\.js"/);
    assert.match(adoptionImport, /from "@r0\/pure\/src\/index\.js"/);
    assert.match(adoptionImport, /formatOrderLabel\(orderLabel\("open"\)\)/);
  });
});
