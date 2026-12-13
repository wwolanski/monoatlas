import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { featureEntries } from "../../../.monoatlas/rules/architecture/feature-entries.js";

// Exercise the complete installed matrix with small definitions. No generated
// entry depends on any other entry, even when both share a feature owner.
export function selfArchitectureSources() {
  const sources = {};
  for (const entry of Object.keys(featureEntries)) {
    const [owner] = entry.split("/");
    const layer = owner === "repository" || owner === "seed" ? "composition" : "domain";
    const implementation = "features/" + owner + "/" + layer + "/fixture.js";
    sources["packages/analyzer/src/" + implementation] = "export const value = 1;";
    sources["packages/analyzer/src/features/" + entry + ".ts"] = 'export { value } from "#src/' + implementation + '";';
  }
  return {
    ...sources,
    "packages/analyzer/src/index.ts": 'export { value } from "#src/features/analysis/index.js";',
    "packages/analyzer/src/public/architecture.js": 'export { architecture } from "#src/features/architecture/index.js";',
    "packages/analyzer/src/features/architecture/index.ts": 'export { architecture } from "#src/features/architecture/domain/index.js";',
    "packages/analyzer/src/features/architecture/domain/index.js": "export const architecture = {};",
    "packages/analyzer/src/public/registry.js": 'export { registry } from "#src/features/rules/index.js";',
    "packages/analyzer/src/features/rules/index.ts": 'export { registry } from "#src/features/rules/domain/registry/index.js";',
    "packages/analyzer/src/features/rules/domain/registry/index.js": "export const registry = {};",
    "packages/analyzer/src/public/run-events.js": 'export { value } from "#src/features/analysis/run-events.js";',
  };
}

export function writeSelfRepository(files, directories = [], additionalAnalyzerExports = {}, additionalAnalyzerImports = {}, additionalCliImports = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-boundaries-"));
  const manifests = {
    "packages/analyzer/package.json": { exports: { ".": "./src/index.js", "./run-events": { browser: "./src/public/run-events.js" }, "./architecture": { types: "./src/public/architecture.d.ts", browser: "./src/public/architecture.js", import: "./src/public/architecture.js", default: "./src/public/architecture.js" }, "./registry": { browser: "./src/public/registry.js", default: "./src/public/registry.js" }, "./layered": "./src/public/layered/index.js", ...additionalAnalyzerExports }, imports: { "#src/*": "./src/*", "#tests/*": "./tests/*", ...additionalAnalyzerImports } },
    "packages/cli/package.json": { exports: { ".": "./src/run-cli.js" }, imports: { "#cli/*": "./src/*", ...additionalCliImports } },
    "packages/workspace-routes/package.json": { name: "@monoatlas/workspace-routes", type: "module", exports: { ".": "./src/index.js" } },
    "apps/web/package.json": { private: true },
  };
  for (const [name, source] of Object.entries({
    ...Object.fromEntries(Object.entries(manifests).map(([file, manifest]) => [file, JSON.stringify(manifest)])),
    ...selfArchitectureSources(),
    "packages/workspace-routes/src/index.js": "export const workspaceRoutes = {};",
    ...files,
  })) {
    if (source === null) continue;
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), source);
  }
  for (const directory of directories) fs.mkdirSync(path.join(root, directory), { recursive: true });
  return root;
}
