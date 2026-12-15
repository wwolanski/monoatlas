/*
 * @scenario-id monoatlas-analyzer-repository-rule-application-context
 * @targets package:analyzer
 * @scenario discovers client references without normalizing server architectures (wrapped: %s)
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: discovers client references without normalizing server architectures (wrapped: %s)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ruleApplicationReferences } from "#src/features/repository/composition/operations/observations.js";
import { linkWorkspaceNodeModules } from "#tests/support/link-workspace-node-modules.js";
import { analyzeRepository } from "@monoatlas/analyzer";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";
import { loadConfig } from "@monoatlas/analyzer/config";
import { seedWorkspace } from "@monoatlas/analyzer/workspace";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";


const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-application-owners-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } } });
  linkWorkspaceNodeModules(root);
  return root;
}

describe("rule application owner discovery", () => {
  it.each([false, true])("discovers client references without normalizing server architectures (wrapped: %s)", (wrapped) => {
    const model = resolveRepositoryModel(repositoryModelConfig({ packages: [], unmanaged: [] }));
    const references = ruleApplicationReferences(wrapped ? { model } : model);

    expect(references.map(({ applicationId }) => applicationId)).toEqual(["storefront", "admin"]);
    for (const reference of references) {
      const application = model.applications.find(({ id }) => id === reference.applicationId)!;
      expect(reference.applicationOwner).toEqual(application.owner);
      expect(reference.nodes.find(({ role }) => role === "feature")!.path).toBe(`${application.root}/src/features/orders`);
    }
  });

  it("does not create client references for server-only models or clients without an architecture", () => {
    const serverOnly = resolveRepositoryModel(repositoryModelConfig({ apps: [], packages: [], unmanaged: [] }));
    expect(ruleApplicationReferences(serverOnly)).toEqual([]);

    const model = resolveRepositoryModel(repositoryModelConfig({ servers: [], packages: [], unmanaged: [] }));
    for (const application of model.applications) Object.assign(application, { architecture: null });
    expect(ruleApplicationReferences(model)).toEqual([]);
  });

  it("preserves validation of the selected client architecture version", () => {
    const model = resolveRepositoryModel(repositoryModelConfig({ servers: [], packages: [], unmanaged: [] }));
    Object.assign(model.applications[0].architecture!, { version: 1 });
    expect(() => ruleApplicationReferences(model)).toThrow("architecture.version must be 2");
  });

  it.each(["2-orders", "invalid.name", "repository"])("reports owner %s created by an extension after preflight as a structure finding", { timeout: 30_000 }, async (name) => {
    const root = fixture();
    const relative = `client/src/features/${name}`;
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), [
      'import fs from "node:fs";',
      `const directory = new URL(${JSON.stringify(`../${relative}/`)}, import.meta.url);`,
      "fs.mkdirSync(directory);",
      'fs.writeFileSync(new URL("README.md", directory), "Feature notes.\\n");',
      "export default {};",
    ].join("\n"));

    const result = await analyzeRepository({ root, command: "repo" });

    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.configuration).toHaveProperty("status", "resolved");
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      ruleId: "STRUCTURE-007",
      location: expect.objectContaining({ file: relative }),
      message: expect.stringContaining("cannot be represented by the configured reference profile"),
    }));
  });

  it("reports unrepresentable physical feature names during analysis", async () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "client/src/features/invalid.name"));
    const result = await analyzeRepository({ root, command: "repo" });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "STRUCTURE-007", location: { file: "client/src/features/invalid.name" } }));
  });

  it("derives feature owners only from canonical application declarations", () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "client/src/features/returns"));
    fs.mkdirSync(path.join(root, "client/src/features/invalid.name"));
    const config = loadConfig(root);
    Array.prototype.push.call(config.model.applications.find(({ id }) => id === "client")!.units, { id: "billing" });

    const references = ruleApplicationReferences(config);
    const owners = new Set(references.flatMap((reference) => reference.nodes.filter((node) => node.owner !== "repository").map((node) => node.owner)));

    expect([...owners].sort()).toEqual(["billing", "orders"]);
  });

  it("continues rejecting invalid owner names declared in configuration", () => {
    const root = fixture();
    const config = loadConfig(root);
    Array.prototype.push.call(config.model.applications.find(({ id }) => id === "client")!.units, { id: "invalid.name" });
    expect(() => ruleApplicationReferences(config)).toThrow(/feature/i);
  });
});
