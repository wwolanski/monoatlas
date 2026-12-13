/*
 * @scenario-id monoatlas-analyzer-providers-react-platform
 * @targets package:analyzer
 * @scenario reports the exact source-owning manifest as execution scope
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: reports the exact source-owning manifest as execution scope
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkReactPlatform, reactPlatformScope } from "#src/features/analysis/composition/operations/react-platform.js";

const roots: string[] = [];

function createRoot({ appDependencies = {}, appManifestFields = {}, rootDependencies = {}, versions = {}, withAppManifest = true, parentDirectory = null as string | null } = {}) {
  const root = parentDirectory ? path.join(parentDirectory, "repo") : fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-react-platform-"));
  if (parentDirectory) fs.mkdirSync(root, { recursive: true });
  roots.push(root);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "repo", dependencies: rootDependencies }));
  fs.mkdirSync(path.join(root, "apps/web/src"), { recursive: true });
  if (withAppManifest) {
    fs.writeFileSync(path.join(root, "apps/web/package.json"), JSON.stringify({ name: "web", ...appManifestFields, dependencies: appDependencies }));
  }
  for (const [name, version] of Object.entries(versions)) {
    const directory = path.join(root, "node_modules", ...name.split("/"));
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name, version, main: "index.js" }));
    fs.writeFileSync(path.join(directory, "index.js"), "module.exports = {};\n");
  }
  return root;
}

const reactVersions = { react: "19.3.1", "react-dom": "19.3.1" };
const supportedDependencies = { react: "^19.0.0", "react-dom": "^19.0.0" };

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("React package dependency requirements", () => {
  it("reports the exact source-owning manifest as execution scope", () => {
    const root = createRoot();
    expect(reactPlatformScope({ root, paths: { source: "apps/web/src" } })).toMatchObject({
      kind: "paths",
      paths: ["apps/web/package.json"],
      coverage: "complete",
    });
  });

  it("keeps manifest scope repository-relative when the repository root is a symlink", () => {
    const root = createRoot({ appDependencies: supportedDependencies, versions: reactVersions });
    const alias = `${root}-alias`;
    fs.symlinkSync(root, alias, "dir");
    roots.push(alias);

    expect(reactPlatformScope({ root: alias, paths: { source: "apps/web/src" } }).paths)
      .toEqual(["apps/web/package.json"]);
    expect(checkReactPlatform({ root: alias, paths: { source: "apps/web/src" } })).toEqual([]);
  });

  it("requires React and React DOM in the package owning paths.source", () => {
    const root = createRoot({ versions: reactVersions });
    const diagnostics = checkReactPlatform({ root, paths: { source: "apps/web/src" } });

    expect(diagnostics.map((entry) => entry.ruleId)).toEqual(["DEPS-008", "DEPS-008"]);
    expect(diagnostics.map((entry) => entry.evidence && typeof entry.evidence === "object" && "package" in entry.evidence && entry.evidence.package)).toEqual(["react", "react-dom"]);
    expect(diagnostics[0]).toMatchObject({ location: { file: "apps/web/package.json" } });
  });

  it("passes with supported declarations and installations in the owning workspace", () => {
    const root = createRoot({ appDependencies: supportedDependencies, versions: reactVersions });
    expect(checkReactPlatform({ root, paths: { source: "apps/web/src" } })).toEqual([]);
  });

  it("resolves installed React from the repository root for a scoped workspace check", () => {
    const root = createRoot({ appDependencies: supportedDependencies, versions: reactVersions });
    fs.mkdirSync(path.join(root, ".monoatlas"));

    expect(checkReactPlatform({ root: path.join(root, "apps/web"), paths: { source: "src" } })).toEqual([]);
  });

  it("does not resolve React from node_modules above the repository root", () => {
    const parentDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-react-parent-"));
    roots.push(parentDirectory);
    const root = createRoot({ parentDirectory });
    for (const [name, version] of Object.entries(reactVersions)) {
      const directory = path.join(parentDirectory, "node_modules", name);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name, version }));
    }

    const diagnostics = checkReactPlatform({ root, paths: { source: "apps/web/src" } });
    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["DEPS-008", "DEPS-008", "DEPS-012", "DEPS-012"]);
    expect(diagnostics[0].evidence).toMatchObject({ installedVersion: null });
  });

  it("does not accept a package with the requested folder but a different manifest name", () => {
    const root = createRoot({ appDependencies: supportedDependencies, versions: reactVersions });
    fs.writeFileSync(path.join(root, "node_modules/react/package.json"), JSON.stringify({ name: "not-react", version: "19.3.1" }));

    const diagnostics = checkReactPlatform({ root, paths: { source: "apps/web/src" } });
    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["DEPS-012"]);
    expect(diagnostics[0].evidence).toMatchObject({ package: "react", installedVersion: null });
  });

  it("falls back to the repository manifest when no nearer package manifest exists", () => {
    const root = createRoot({ rootDependencies: supportedDependencies, versions: reactVersions, withAppManifest: false });
    expect(checkReactPlatform({ root, paths: { source: "apps/web/src" } })).toEqual([]);
  });

  it("rejects source roots or owning manifests that resolve outside the repository", () => {
    const root = createRoot();
    const external = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-react-external-"));
    roots.push(external);
    const source = path.join(root, "apps/web/src");
    fs.rmSync(source, { recursive: true, force: true });
    fs.mkdirSync(path.join(external, "src"), { recursive: true });
    fs.symlinkSync(path.join(external, "src"), source, "dir");
    expect(() => checkReactPlatform({ root, paths: { source: "apps/web/src" } }))
      .toThrow("resolves outside the repository root");

    fs.rmSync(source);
    fs.mkdirSync(source, { recursive: true });
    fs.rmSync(path.join(root, "apps/web/package.json"));
    fs.writeFileSync(path.join(external, "package.json"), JSON.stringify({ name: "outside" }));
    fs.symlinkSync(path.join(external, "package.json"), path.join(root, "apps/web/package.json"));
    expect(() => checkReactPlatform({ root, paths: { source: "apps/web/src" } }))
      .toThrow("must not be a symbolic link");
  });

  it("rejects unsupported declared or installed majors with actionable diagnostics", () => {
    const root = createRoot({
      appDependencies: { react: "^18.0.0", "react-dom": "^19.0.0" },
      versions: { react: "18.3.1", "react-dom": "18.3.1" },
    });
    const diagnostics = checkReactPlatform({ root, paths: { source: "apps/web/src" } });

    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["DEPS-009", "DEPS-009", "DEPS-010", "DEPS-011"]);
  });

  it("does not accept prerelease UI runtime versions", () => {
    const root = createRoot({
      appDependencies: supportedDependencies,
      versions: { react: "19.3.1-beta.1", "react-dom": "19.3.1-beta.1" },
    });
    const diagnostics = checkReactPlatform({ root, paths: { source: "apps/web/src" } });

    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["DEPS-009", "DEPS-009", "DEPS-011", "DEPS-011"]);
  });

  it("requires installed React and React DOM versions to match exactly", () => {
    const root = createRoot({
      appDependencies: supportedDependencies,
      versions: { react: "19.3.1", "react-dom": "19.2.0" },
    });
    const diagnostics = checkReactPlatform({ root, paths: { source: "apps/web/src" } });

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ ruleId: "DEPS-013", evidence: { reactVersion: "19.3.1", reactDomVersion: "19.2.0" } });
  });

  it("uses peer declarations for React package owners and checks the pair only when both packages are planned", () => {
    const root = createRoot({ versions: { react: "19.3.1", "react-dom": "19.2.0" } });
    const source = path.join(root, "packages/ui/src");
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(root, "packages/ui/package.json"), JSON.stringify({
      name: "@example/ui",
      peerDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
      devDependencies: { react: "19.3.1" },
    }));

    const paired = checkReactPlatform({ root, paths: { source: "packages/ui/src" },
      manifestFields: ["peerDependencies"], requiredPackages: ["react", "react-dom"] });
    expect(paired.map(({ ruleId }) => ruleId)).toEqual(["DEPS-013"]);
    expect(paired[0]).toMatchObject({ location: { file: "packages/ui/package.json" } });

    expect(checkReactPlatform({ root, paths: { source: "packages/ui/src" },
      manifestFields: ["peerDependencies"], requiredPackages: ["react"] })).toEqual([]);
  });

  it("reports misplaced or duplicate React declarations in other dependency fields", () => {
    const root = createRoot({
      appDependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
      appManifestFields: { devDependencies: { react: "^18.0.0" } },
      versions: reactVersions,
    });
    const diagnostics = checkReactPlatform({ root, paths: { source: "apps/web/src" } });

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].ruleId).toBe("DEPS-008");
    expect(diagnostics[0].message).toContain("react is declared in dependencies and devDependencies");
  });

  it("honors the established rule control behavior", () => {
    const root = createRoot();
    expect(checkReactPlatform({ root, paths: { source: "apps/web/src" }, ruleControls: Object.fromEntries(["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012", "DEPS-013"].map((id) => [id, false])) })).toEqual([]);
    expect(checkReactPlatform({ root, paths: { source: "apps/web/src" }, ruleControls: { "DEPS-008": { severity: "warning" } } })[0].severity).toBe("warning");
  });
});
