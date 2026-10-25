import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { analyzeRepository, inspectRepositoryPath } from "@repoatlas/analyzer";
import { createReferenceArchitecture, getArchitectureOptions } from "@repoatlas/analyzer/architecture";
import { loadConfig } from "@repoatlas/analyzer/config";
import { seedWorkspace } from "@repoatlas/analyzer/workspace";
import { checkReferenceStructure } from "@/infrastructure/repository/checks/reference-structure.js";
import { linkWorkspaceNodeModules } from "@tests/helpers/link-workspace-node-modules.js";

const roots = [];
function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-preset-"));
  roots.push(root);
  return root;
}
const profile = (preset) => ({ presets: { "backend-integration": { preset, version: 1 } } });
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

it.each([
  ["simple", "api"], ["standard", "api"], ["advanced", "api"],
])("seeds %s, passes every provider and reports a removed required API boundary", async (preset, boundary) => {
  const root = temporaryRoot();
  const options = { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } }, architecture: { version: 2,
    layers: { infrastructure: "adapters" }, extensions: { "backend-integration": true },
    features: { orders: profile(preset) } } };
  const preview = seedWorkspace(root, { ...options, dryRun: true });
  expect(fs.readdirSync(root)).toEqual([]);
  seedWorkspace(root, options);
  linkWorkspaceNodeModules(root);
  const config = loadConfig(root);
  expect(config.architecture.features.orders.presets).toEqual(profile(preset).presets);
  expect(config.architecture.features.orders.decisions).toMatchObject({
    "api-contracts": preset === "simple" ? "colocated" : "dto",
    "api-operations": preset === "advanced" ? "read-write" : "flat",
    "use-case-organization": "flat",
  });
  expect(seedWorkspace(root, options).entries).toEqual([]);
  const result = await analyzeRepository({ root, command: "check" });
  expect(result.errors).toEqual([]);
  expect(result.diagnostics).toEqual([]);
  expect(result.ok).toBe(true);
  const target = `client/src/features/orders/adapters/${boundary}`;
  expect(preview.directories).toContain(target);
  const inspected = inspectRepositoryPath({ root, target });
  const reference = createReferenceArchitecture({ architecture: config.architecture, paths: config.paths, featureName: "orders" });
  const node = reference.nodes.find((entry) => entry.path === target);
  expect(inspected.context.presets).toEqual(reference.presetRecord);
  expect(inspected.options).toEqual(getArchitectureOptions(reference, node, { featureName: "orders" }));
  expect(inspected.context.decisions.filter((entry) => entry.module === "backend-integration").every((entry) => entry.source === "feature")).toBe(true);
  fs.rmSync(path.join(root, target), { recursive: true });
  const violations = checkReferenceStructure(config);
  expect(violations).toContainEqual(expect.objectContaining({ ruleId: "STRUCTURE-004", location: { file: target } }));
  expect(inspectRepositoryPath({ root, target }).status).toBe("missing-declared");
}, 30000);

it("checks mixed local profiles with independent requirements and unchanged role boundaries", () => {
  const root = temporaryRoot();
  const architecture = { version: 2, layers: { infrastructure: "adapters" },
    extensions: { "backend-integration": true }, features: { orders: profile("advanced"), billing: profile("simple") } };
  seedWorkspace(root, { architecture, featureName: "orders", applications: { client: { kind: "react-client", root: "client" } } });
  const billing = path.join(root, "client/src/features/billing");
  fs.mkdirSync(path.join(billing, "adapters/api"), { recursive: true });
  fs.writeFileSync(path.join(billing, "index.ts"), "// Public entrypoint.\n");
  const config = loadConfig(root);
  expect(checkReferenceStructure(config)).toEqual([]);
  expect(inspectRepositoryPath({ root, target: "client/src/features/billing/adapters/api" }).context.presets[0]).toMatchObject({ preset: "simple", status: "exact" });
  fs.rmSync(path.join(root, "client/src/features/orders/adapters/api"), { recursive: true });
  const violations = checkReferenceStructure(config);
  expect(violations).toContainEqual(expect.objectContaining({ location: { file: "client/src/features/orders/adapters/api" } }));
  expect(violations.some((entry) => entry.location.file.includes("billing"))).toBe(false);
});
