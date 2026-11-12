/*
 * @scenario-id repoatlas-analyzer-repository-analysis-toolchain
 * @targets package:analyzer
 * @scenario reports project-local TypeScript before analyzer fallback and normalizes repository paths
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: reports project-local TypeScript before analyzer fallback and normalizes repository paths
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computeAnalyzerSourceFingerprint, describeAnalysisToolchain } from "../../../src/infrastructure/repository/analysis-toolchain.js";

const roots = [];
function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-toolchain-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "toolchain-fixture", version: "1.0.0" }));
  return root;
}

function installTypeScript(root, relativeRoot, { version = "5.9.3", manifest = true, dependencies = {} } = {}) {
  const packageRoot = path.join(root, relativeRoot, "node_modules/typescript");
  fs.mkdirSync(path.join(packageRoot, "lib"), { recursive: true });
  fs.mkdirSync(path.join(packageRoot, "bin"), { recursive: true });
  fs.writeFileSync(path.join(packageRoot, "lib/typescript.js"), `module.exports = { version: ${JSON.stringify(version)} };\n`);
  fs.writeFileSync(path.join(packageRoot, "bin/tsc"), "process.exit(0);\n");
  if (manifest) fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({
    name: "typescript", version, main: "lib/typescript.js", bin: { tsc: "./bin/tsc" }, dependencies,
  }));
}

afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe("analysis toolchain identity", () => {
  it("reports project-local TypeScript before analyzer fallback and normalizes repository paths", () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(root, "apps/client"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/client/tsconfig.json"), "{}");
    installTypeScript(root, "apps/client", { version: "4.8.0" });
    const inventory = { nodes: [{ id: "client", root: "apps/client", manifestPath: "apps/client/package.json", manifest: { name: "@fixture/client" } }] };
    const result = describeAnalysisToolchain({ root, inventory, projects: [{ path: "apps/client/tsconfig.json", workspaceId: "client" }] });
    const typescript = result.providers.find(({ name }) => name === "typescript");

    expect(result).toMatchObject({ node: process.version, platform: process.platform, architecture: process.arch,
      analyzer: { version: expect.any(String), sourceFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) } });
    expect(typescript).toMatchObject({ workspaceId: "client", project: "apps/client/tsconfig.json", version: "4.8.0",
      status: "available", manifest: "apps/client/node_modules/typescript/package.json", requiredRange: "^5.9.3", compatible: false,
      resolvedFrom: "apps/client/tsconfig.json", contentFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(result.providers.find(({ name }) => name === "eslint")).toMatchObject({ workspaceId: "$analyzer", status: "available", compatible: true });
    expect(result.providers.find(({ name }) => name === "knip")).toMatchObject({ workspaceId: "$analyzer", status: "available", compatible: true });
    expect(result.errors).toEqual([]);
  });

  it("uses analyzer TypeScript fallback when a project has no local installation", () => {
    const root = makeRoot();
    const result = describeAnalysisToolchain({ root, inventory: { nodes: [] }, projects: [{ path: "tsconfig.json", workspaceId: "$root" }] });
    const typescript = result.providers.find(({ name }) => name === "typescript");
    expect(typescript).toMatchObject({ workspaceId: "$root", status: "available", requiredRange: "^5.9.3", compatible: true });
    expect(typescript.resolvedFrom).toMatch(/packages\/analyzer\/src\/infrastructure\/repository\/analysis-toolchain\.js$/);
    expect(path.isAbsolute(typescript.manifest)).toBe(true);
  });

  it("marks unresolved package metadata unavailable instead of inventing a version", () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(root, "apps/client/node_modules/typescript"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/client/node_modules/typescript/index.js"), "module.exports = {};\n");
    const result = describeAnalysisToolchain({ root, inventory: { nodes: [] }, projects: [{ path: "apps/client/tsconfig.json", workspaceId: "client" }] });
    const typescript = result.providers.find(({ name }) => name === "typescript");
    expect(typescript).toMatchObject({ workspaceId: "client", version: null, status: "unavailable", manifest: null, compatible: null });
    expect(typescript.error).toMatch(/package manifest/);
  });

  it("changes implementation fingerprints when source bytes change and stays stable otherwise", () => {
    const root = makeRoot();
    const source = path.join(root, "src");
    const manifest = path.join(root, "package.json");
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, "adapter.js"), "export const adapter = 1;\n");
    const first = computeAnalyzerSourceFingerprint(source, manifest);
    expect(computeAnalyzerSourceFingerprint(source, manifest)).toBe(first);
    fs.writeFileSync(path.join(source, "adapter.js"), "export const adapter = 2;\n");
    expect(computeAnalyzerSourceFingerprint(source, manifest)).not.toBe(first);
  });

  it("changes provider content identity when a resolved executable changes without a version change", () => {
    const root = makeRoot();
    installTypeScript(root, "apps/client", { version: "5.9.3" });
    const project = { path: "apps/client/tsconfig.json", workspaceId: "client" };
    const first = describeAnalysisToolchain({ root, inventory: { nodes: [] }, projects: [project] }).providers.find(({ name }) => name === "typescript");
    fs.writeFileSync(path.join(root, "apps/client/node_modules/typescript/bin/tsc"), "process.exit(1);\n");
    const second = describeAnalysisToolchain({ root, inventory: { nodes: [] }, projects: [project] }).providers.find(({ name }) => name === "typescript");
    expect(second.version).toBe(first.version);
    expect(second.contentFingerprint).not.toBe(first.contentFingerprint);
    expect(second.manifest).toBe(first.manifest);
  });

  it("fingerprints runtime dependency source bytes without rescanning duplicate packages per call", () => {
    const root = makeRoot();
    installTypeScript(root, "apps/client", { dependencies: { "runtime-helper": "1.0.0" } });
    const helperRoot = path.join(root, "apps/client/node_modules/runtime-helper");
    fs.mkdirSync(helperRoot, { recursive: true });
    fs.writeFileSync(path.join(helperRoot, "package.json"), JSON.stringify({ name: "runtime-helper", version: "1.0.0", main: "index.js" }));
    const helperSource = path.join(helperRoot, "index.js");
    fs.writeFileSync(helperSource, "module.exports = 1;\n");
    const projects = ["apps/client/tsconfig.json", "apps/client/second.tsconfig.json"]
      .map((project, index) => ({ path: project, workspaceId: `client-${index}` }));
    const first = describeAnalysisToolchain({ root, inventory: { nodes: [] }, projects });
    const firstTypeScript = first.providers.find(({ name, project }) => name === "typescript" && project === projects[0].path);
    const firstHelper = firstTypeScript.runtimeDependencies.packages.find(({ name }) => name === "runtime-helper");

    fs.writeFileSync(helperSource, "module.exports = 2;\n");
    const second = describeAnalysisToolchain({ root, inventory: { nodes: [] }, projects });
    const secondTypeScript = second.providers.find(({ name, project }) => name === "typescript" && project === projects[0].path);
    const secondHelper = secondTypeScript.runtimeDependencies.packages.find(({ name }) => name === "runtime-helper");

    expect(firstHelper).toMatchObject({ version: "1.0.0", files: ["index.js", "package.json"] });
    expect(secondHelper.version).toBe(firstHelper.version);
    expect(secondHelper.contentFingerprint).not.toBe(firstHelper.contentFingerprint);
    expect(firstTypeScript.contentFingerprint).not.toBe(secondTypeScript.contentFingerprint);
    expect(second.providers.filter(({ name }) => name === "typescript")).toHaveLength(2);
  });
});
