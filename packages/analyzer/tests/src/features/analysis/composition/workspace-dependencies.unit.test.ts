import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ProviderContext, WorkspaceInventory, WorkspaceNode } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { checkWorkspaceDependencies } from "#src/features/analysis/composition/workspace-dependencies.js";
import { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";
import { createPortableArchitecture, resolveRepositoryModel } from "#src/features/architecture/index.js";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];

function ownerContext(root: string, config: ProviderContext["config"], node: WorkspaceNode): ProviderContext {
  const inventory: WorkspaceInventory = { nodes: [node], files: [], issues: [], excluded: [] };
  const graph: ProviderContext["graph"] = { nodes: inventory.nodes, edges: [], errors: [], prerequisites: [], unknown: [] };
  return { root, config, command: "repo", projects: [], inventory, graph,
    analysisScope: resolveWorkspaceAnalysisScope({ model: config.model, inventory, graph }) };
}

afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe("workspace dependency owner plans", () => {
  it("routes a portable React package to peer declarations and checks the explicitly declared pair", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-workspace-dependencies-"));
    roots.push(root);
    const manifest = "packages/ui/package.json";
    const manifestPath = path.join(root, manifest);
    const reactDirectory = path.join(root, "node_modules/react");
    const reactDomDirectory = path.join(root, "node_modules/react-dom");
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.mkdirSync(reactDirectory, { recursive: true });
    fs.mkdirSync(reactDomDirectory, { recursive: true });
    fs.writeFileSync(manifestPath, JSON.stringify({ peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" } }));
    fs.writeFileSync(path.join(reactDirectory, "package.json"), JSON.stringify({ name: "react", version: "19.3.1" }));
    fs.writeFileSync(path.join(reactDomDirectory, "package.json"), JSON.stringify({ name: "react-dom", version: "19.2.0" }));

    const owner = { kind: "package", packageId: "ui", workspaceId: "ui" } as const;
    const authored = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
      { id: "ui", workspaceId: "ui", root: "packages/ui", name: "@example/ui", capabilities: ["browser"] },
    ] });
    authored.packages.ui.policy.layout = "flat";
    authored.packages.ui.policy.portable = { ...createPortableArchitecture({ react: true }, {}, ["src"]), sourceRoots: ["src"] };
    const model = resolveRepositoryModel(authored);
    const workspaceNode = { id: "ui", workspaceId: "ui", root: "packages/ui", manifestPath: manifest,
      manifest: { peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" } }, managed: true, owner };
    const context = ownerContext(root, { ...authored, model }, workspaceNode);
    const output = checkWorkspaceDependencies(context);
    expect(output.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["DEPS-013"]);
    expect(output.diagnostics[0]).toMatchObject({ location: { file: manifest } });
    expect(output.execution).toContainEqual(expect.objectContaining({
      ruleId: "DEPS-013", status: "completed", owner,
      scope: expect.objectContaining({ kind: "paths", paths: [manifest], coverage: "observed" }),
    }));

    fs.rmSync(path.join(reactDomDirectory, "package.json"));
    const unavailable = checkWorkspaceDependencies(context);
    expect(unavailable.execution).toContainEqual(expect.objectContaining({ ruleId: "DEPS-013", status: "unknown", owner }));
    expect(unavailable.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["DEPS-012"]);

    const reactOnlyContext = ownerContext(root, context.config,
      { ...workspaceNode, manifest: { peerDependencies: { react: "^19.0.0" } } });
    const reactOnly = checkWorkspaceDependencies(reactOnlyContext);
    expect(reactOnly.diagnostics).toEqual([]);
    expect(reactOnly.execution).toContainEqual(expect.objectContaining({ ruleId: "DEPS-013", status: "not-applicable", owner }));
  });

  it("checks a selected server integration at its workspace manifest and omits DEPS-013", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-server-dependencies-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, "services/api"), { recursive: true });
    fs.writeFileSync(path.join(root, "services/api/package.json"), JSON.stringify({ name: "api" }));
    const authored = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }] });
    authored.applications.api.architecture.modules.orders.portable = { ...createPortableArchitecture(
      { "backend-integration": true, "workflow-state": true }, { "workflow-engine": "xstate" }, [],
    ), sourceRoots: [] };
    authored.applications.api.rules = { "DEPS-008": false };
    const model = resolveRepositoryModel(authored);
    const owner = { kind: "application", applicationId: "api", workspaceId: "api" } as const;
    const context = ownerContext(root, { ...authored, model }, { id: "api", root: "services/api",
      manifestPath: "services/api/package.json", manifest: { name: "api" }, managed: true, owner });
    const output = checkWorkspaceDependencies(context);
    expect(output.diagnostics.some(({ ruleId, location }) => ruleId === "DEPS-008" && location?.file === "services/api/package.json")).toBe(false);
    expect(output.diagnostics.some(({ ruleId, location }) => ruleId === "DEPS-012" && location?.file === "services/api/package.json")).toBe(true);
    expect(output.execution).toContainEqual(expect.objectContaining({ ruleId: "DEPS-008", status: "disabled", owner,
      scope: expect.objectContaining({ paths: ["services/api/package.json"] }) }));
    expect(output.diagnostics.some(({ ruleId }) => ruleId === "DEPS-013")).toBe(false);
    expect(output.execution.some(({ ruleId }) => ruleId === "DEPS-013")).toBe(false);
  });
});
