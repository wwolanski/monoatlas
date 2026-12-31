/*
 * @scenario-id monoatlas-analyzer-workspace-preset-seed
 * @targets package:analyzer
 * @scenario seeds %s with zero provider errors and reports a removed required API boundary
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: seeds %s with zero provider errors and reports a removed required API boundary
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";

import { checkReferenceStructure } from "#src/features/analysis/composition/operations/reference-structure.js";
import { linkWorkspaceNodeModules } from "#tests/support/link-workspace-node-modules.js";
import { analyzeRepository, inspectRepositoryPath } from "@monoatlas/analyzer";
import { createReferenceArchitecture, getArchitectureOptions } from "@monoatlas/analyzer/architecture";
import { loadConfig } from "@monoatlas/analyzer/config";
import { seedWorkspace } from "@monoatlas/analyzer/workspace";


const roots: string[] = [];
function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-preset-"));
  roots.push(root);
  return root;
}
const profile = (preset: string) => ({ presets: { "backend-integration": { preset, version: 1 as const } } });
type FixtureTooling = ReturnType<typeof loadConfig>["tooling"] & { paths: { packages: string | null; tsconfig: string | null }; testing: object; ignores: string[]; rules: object };
const ownerPaths = (root: string, config: ReturnType<typeof loadConfig>) => {
  const tooling = config.tooling as FixtureTooling;
  const application = config.model.applications.find(({ id }) => id === "client")!;
  return {
    root,
    source: application.paths.source,
    features: application.paths.units,
    tests: application.paths.tests,
    packages: tooling.paths.packages,
    tsconfig: tooling.paths.tsconfig,
  };
};
const ownerConfig = (root: string, config: ReturnType<typeof loadConfig>) => {
  const application = config.applications.client;
  if (application.architecture?.profile !== "feature-layered") throw new Error("Missing client architecture");
  const tooling = config.tooling as FixtureTooling;
  const paths = ownerPaths(root, config);
  return {
    root: paths.root,
    architecture: application.architecture,
    paths,
    testing: tooling.testing,
    ignores: tooling.ignores,
    rules: { ...tooling.rules, ...application.rules },
  };
};
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

it.each([
  ["simple", "api"], ["standard", "api"], ["advanced", "api"],
])("seeds %s with zero provider errors and reports a removed required API boundary", async (preset, boundary) => {
  const root = temporaryRoot();
  const options = { featureNames: ["orders"], applications: { client: { kind: "react-client" as const, root: "client" } }, architecture: { version: 2 as const,
    layers: { infrastructure: "adapters" }, extensions: { "backend-integration": true },
    features: { orders: profile(preset) } } };
  const preview = seedWorkspace(root, { ...options, dryRun: true });
  expect(fs.readdirSync(root)).toEqual([]);
  seedWorkspace(root, options);
  linkWorkspaceNodeModules(root);
  const config = loadConfig(root);
  if (config.applications.client.architecture?.profile !== "feature-layered") throw new Error("Missing client architecture");
  expect(config.applications.client.architecture.features.orders.presets).toEqual(profile(preset).presets);
  expect(config.applications.client.architecture.features.orders.decisions).toMatchObject({
    "api-contracts": preset === "simple" ? "colocated" : "dto",
    "api-operations": preset === "advanced" ? "read-write" : "flat",
    "use-case-organization": "flat",
  });
  expect(seedWorkspace(root, options).entries).toEqual([]);
  const target = `client/src/features/orders/adapters/${boundary}`;
  const operationDirectory = preset === "advanced" ? `${target}/read` : target;
  fs.mkdirSync(path.join(root, operationDirectory), { recursive: true });
  fs.writeFileSync(path.join(root, operationDirectory, "orders.ts"), 'export const fetchBackend = (): Promise<Response> => fetch("/orders");\n');
  const operationImport = operationDirectory.replace(/^client\/src\//, "@/");
  fs.writeFileSync(path.join(root, operationDirectory, "client.ts"), [
    `import { fetchBackend } from "${operationImport}/orders.js";`,
    "export const loadOrders = (): Promise<Response> => fetchBackend();",
    "",
  ].join("\n"));
  const result = await analyzeRepository({ root, command: "check" });
  expect(result.errors).toEqual([]);
  expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  expect(result.ok).toBe(true);
  expect(result.unknown).toEqual([]);
  expect(preview.directories).toContain(target);
  const inspected = inspectRepositoryPath({ root, target });
  const reference = createReferenceArchitecture({ architecture: config.applications.client.architecture,
    paths: ownerPaths(root, config), featureName: "orders" });
  const node = reference.nodes.find((entry) => entry.path === target);
  expect(inspected.context?.presets).toEqual(reference.presetRecord);
  expect(inspected.options).toEqual(getArchitectureOptions(reference, node!, { featureName: "orders" }));
  expect(inspected.context?.decisions.filter((entry) => entry.module === "backend-integration").every((entry) => entry.source === "feature")).toBe(true);
  fs.rmSync(path.join(root, target), { recursive: true });
  const violations = checkReferenceStructure(ownerConfig(root, config));
  expect(violations).toContainEqual(expect.objectContaining({ ruleId: "STRUCTURE-004", location: { file: target } }));
  expect(inspectRepositoryPath({ root, target })).toMatchObject({
    status: "declared",
    existence: { exists: false, kind: "missing" },
  });
});

it("checks mixed local profiles with independent requirements and unchanged role boundaries", () => {
  const root = temporaryRoot();
  const architecture = { version: 2 as const, layers: { infrastructure: "adapters" },
    extensions: { "backend-integration": true }, features: { orders: profile("advanced"), billing: profile("simple") } };
  seedWorkspace(root, { architecture, featureNames: ["orders", "billing"], applications: { client: { kind: "react-client" as const, root: "client" } } });
  const config = loadConfig(root);
  if (config.applications.client.architecture?.profile !== "feature-layered") throw new Error("Missing client architecture");
  expect(checkReferenceStructure(ownerConfig(root, config))).toEqual([]);
  expect(inspectRepositoryPath({ root, target: "client/src/features/billing/adapters/api"  }).context?.presets[0]).toMatchObject({ preset: "simple", status: "exact" });
  fs.rmSync(path.join(root, "client/src/features/orders/adapters/api"), { recursive: true });
  const violations = checkReferenceStructure(ownerConfig(root, config));
  expect(violations).toContainEqual(expect.objectContaining({ location: { file: "client/src/features/orders/adapters/api" } }));
  expect(violations.some((entry) => entry.location?.file?.includes("billing"))).toBe(false);
});
