/*
 * @scenario-id monoatlas-analyzer-repository-analysis-toolchain
 * @targets package:analyzer
 * @scenario reports the consumer's native TypeScript and normalizes repository paths
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the native compiler version and platform artifact resolved for each project.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { describeAnalysisToolchain } from "../../../src/features/analysis/composition/analysis-toolchain.js";
import { computeAnalyzerSourceFingerprint } from "../../../src/features/repository/infrastructure/observation/analyzer-runtime.js";

interface ToolchainFixture {
  root: string;
  inventory: { nodes: { id: string; root: string; manifestPath: string; manifest: { name: string } }[] };
  projects: { path: string; workspaceId: string }[];
}
function describeFixtureAnalysisToolchain({ root, inventory, projects }: ToolchainFixture) {
  return describeAnalysisToolchain({
    root, inventory: { nodes: inventory.nodes.map((node) => ({ ...node, managed: true })), files: [], issues: [], excluded: [] },
    projects: projects.map((project) => ({ ...project, fileNames: [] })),
  });
}

function dependencies(provider: ReturnType<typeof describeAnalysisToolchain>["providers"][number] | undefined) {
  if (!provider || !("runtimeDependencies" in provider) || !provider.runtimeDependencies) {
    throw new Error("Missing provider runtime dependencies");
  }
  return provider.runtimeDependencies.packages;
}

const platformPackage = `@typescript/typescript-${process.platform}-${process.arch}`;
const executableName = process.platform === "win32" ? "tsc.exe" : "tsc";

const roots: string[] = [];
function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-toolchain-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "toolchain-fixture", version: "1.0.0" }));
  return root;
}

function installTypeScript(root: string, relativeRoot: string) {
  const version = "7.0.2";
  const packageRoot = path.join(root, relativeRoot, "node_modules/typescript");
  const platformRoot = path.join(root, relativeRoot, "node_modules", platformPackage);
  fs.mkdirSync(path.join(packageRoot, "bin"), { recursive: true });
  fs.mkdirSync(path.join(platformRoot, "lib"), { recursive: true });
  fs.writeFileSync(path.join(packageRoot, "bin/tsc"), "process.exit(0);\n");
  fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({
    name: "typescript", version, bin: { tsc: "./bin/tsc" }, optionalDependencies: { [platformPackage]: version },
  }));
  fs.writeFileSync(path.join(platformRoot, "package.json"), JSON.stringify({ name: platformPackage, version }));
  const binary = path.join(platformRoot, "lib", executableName);
  fs.writeFileSync(binary, "test binary", { mode: 0o755 });
  return { binary, library: path.join(platformRoot, "lib/lib.d.ts") };
}

afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe("analysis toolchain identity", () => {
  it("reports the project-local native compiler and normalizes repository paths", () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(root, "apps/client"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/client/tsconfig.json"), "{}");
    installTypeScript(root, "apps/client");
    const inventory = { nodes: [{ id: "client", root: "apps/client", manifestPath: "apps/client/package.json", manifest: { name: "@fixture/client" } }] };
    const result = describeFixtureAnalysisToolchain({ root, inventory, projects: [{ path: "apps/client/tsconfig.json", workspaceId: "client" }] });
    const typescript = result.providers.find(({ name }) => name === "typescript");

    expect(result).toMatchObject({ node: process.version, platform: process.platform, architecture: process.arch,
      analyzer: { version: expect.any(String), sourceFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) } });
    expect(typescript).toMatchObject({ workspaceId: "client", project: "apps/client/tsconfig.json", version: "7.0.2",
      status: "available", manifest: "apps/client/node_modules/typescript/package.json", requiredRange: "7.0.2", compatible: true,
      resolvedFrom: "apps/client/tsconfig.json", contentFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(dependencies(typescript)).toEqual(expect.arrayContaining([expect.objectContaining({ name: platformPackage,
      files: expect.arrayContaining([`lib/${executableName}`]) })]));
    for (const [name, adapter, ...runtimePackages] of [
      ["eslint", "eslint/workspace-lint.js", "@typescript-eslint/parser", "@typescript-eslint/types", "@typescript-eslint/utils"],
      ["knip", "knip/workspace-knip.js", "typescript"],
    ]) {
      const provider = result.providers.find((entry) => entry.name === name);
      expect(provider).toMatchObject({ workspaceId: "$analyzer", status: "available", compatible: true });
      expect(provider?.resolvedFrom?.split(path.sep).join("/")).toMatch(`/features/analysis/infrastructure/${adapter}`);
      for (const dependency of runtimePackages) {
        expect(dependencies(provider)).toContainEqual(expect.objectContaining({ name: dependency }));
      }
    }
    expect(result.errors).toEqual([]);
  });

  it("reports missing consumer TypeScript as unavailable", () => {
    const root = makeRoot();
    const result = describeFixtureAnalysisToolchain({ root, inventory: { nodes: [] }, projects: [{ path: "tsconfig.json", workspaceId: "$root" }] });
    const typescript = result.providers.find(({ name }) => name === "typescript");
    expect(typescript).toMatchObject({ workspaceId: "$root", status: "unavailable", requiredRange: "7.0.2", compatible: null });
    expect(typescript?.resolvedFrom).toBe("tsconfig.json");
    expect(typescript?.manifest).toBeNull();
  });

  it("marks unresolved package metadata unavailable instead of inventing a version", () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(root, "apps/client/node_modules/typescript"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/client/node_modules/typescript/index.js"), "module.exports = {};\n");
    const result = describeFixtureAnalysisToolchain({ root, inventory: { nodes: [] }, projects: [{ path: "apps/client/tsconfig.json", workspaceId: "client" }] });
    const typescript = result.providers.find(({ name }) => name === "typescript");
    expect(typescript).toMatchObject({ workspaceId: "client", version: null, status: "unavailable", manifest: null, compatible: null });
    expect(typescript && "error" in typescript && typescript.error).toMatch(/no TypeScript installation/);
  });

  it("hashes relocated distributions identically and requires every shipped runtime input", () => {
    const first = makeRoot();
    const second = makeRoot();
    for (const root of [first, second]) {
      fs.mkdirSync(path.join(root, "dist"));
      fs.writeFileSync(path.join(root, "dist/runtime-files.json"), '["worker.mjs","catalog.json"]');
      fs.writeFileSync(path.join(root, "dist/worker.mjs"), "export {};");
      fs.writeFileSync(path.join(root, "dist/catalog.json"), "{}");
    }
    const fingerprint = (root: string) => computeAnalyzerSourceFingerprint(path.join(root, "dist"), path.join(root, "package.json"));
    expect(fingerprint(first)).toBe(fingerprint(second));
    fs.writeFileSync(path.join(second, "dist/catalog.json"), "[]");
    expect(fingerprint(first)).not.toBe(fingerprint(second));
    fs.rmSync(path.join(second, "dist/worker.mjs"));
    expect(() => fingerprint(second)).toThrow(/Missing analyzer runtime input: worker.mjs/);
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
    const { binary } = installTypeScript(root, "apps/client");
    const project = { path: "apps/client/tsconfig.json", workspaceId: "client" };
    const first = describeFixtureAnalysisToolchain({ root, inventory: { nodes: [] }, projects: [project] }).providers.find(({ name }) => name === "typescript");
    fs.writeFileSync(binary, "updated platform binary");
    const second = describeFixtureAnalysisToolchain({ root, inventory: { nodes: [] }, projects: [project] }).providers.find(({ name }) => name === "typescript");
    if (!first || !second) throw new Error("Missing compiler observations");
    expect(second.version).toBe(first.version);
    expect(second.contentFingerprint).not.toBe(first.contentFingerprint);
    expect(second.manifest).toBe(first.manifest);
  });

  it("fingerprints runtime dependency source bytes without rescanning duplicate packages per call", () => {
    const root = makeRoot();
    const { library } = installTypeScript(root, "apps/client");
    fs.writeFileSync(library, "export type Value = 1;\n");
    const projects = ["apps/client/tsconfig.json", "apps/client/second.tsconfig.json"]
      .map((project, index) => ({ path: project, workspaceId: `client-${index}` }));
    const first = describeFixtureAnalysisToolchain({ root, inventory: { nodes: [] }, projects });
    const firstTypeScript = first.providers.find((provider) => provider.name === "typescript" && "project" in provider && provider.project === projects[0].path);
    const firstHelper = dependencies(firstTypeScript).find(({ name }) => name === platformPackage);

    fs.writeFileSync(library, "export type Value = 2;\n");
    const second = describeFixtureAnalysisToolchain({ root, inventory: { nodes: [] }, projects });
    const secondTypeScript = second.providers.find((provider) => provider.name === "typescript" && "project" in provider && provider.project === projects[0].path);
    const secondHelper = dependencies(secondTypeScript).find(({ name }) => name === platformPackage);

    expect(firstHelper).toMatchObject({ version: "7.0.2", files: expect.arrayContaining(["lib/lib.d.ts", "package.json"]) });
    if (!firstHelper || !secondHelper || !firstTypeScript || !secondTypeScript) throw new Error("Missing runtime observations");
    expect(secondHelper.version).toBe(firstHelper.version);
    expect(secondHelper.contentFingerprint).not.toBe(firstHelper.contentFingerprint);
    expect(firstTypeScript.contentFingerprint).not.toBe(secondTypeScript.contentFingerprint);
    expect(second.providers.filter(({ name }) => name === "typescript")).toHaveLength(2);
  });
});
