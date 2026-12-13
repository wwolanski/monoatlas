/*
 * @scenario-id monoatlas-analyzer-providers-library-dependencies
 * @targets package:analyzer
 * @scenario passes when both declared runtime ranges and installed versions support v5
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: passes when both declared runtime ranges and installed versions support v5
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkLibraryDependencies } from "#src/features/analysis/composition/operations/library-dependencies.js";
import { checkLibraryDependencyRequirements } from "#src/features/analysis/infrastructure/checks/library-dependencies.js";
import type { ArchitectureInput, LibraryIntegrationPackage } from "#src/features/architecture/index.js";

const roots: string[] = [];
const packageNames = ["@tanstack/query-core", "@tanstack/react-query"];

function createRoot({ packageVersions = {}, declared = {} }: { packageVersions?: Record<string, string>; declared?: Record<string, string> } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-tanstack-deps-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
  fs.mkdirSync(path.join(root, "src/app"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
    name: "tanstack-check-fixture",
    dependencies: declared,
  }, null, 2));
  for (const name of packageNames) {
    const version = packageVersions[name];
    if (!version) continue;
    const directory = path.join(root, "node_modules", ...name.split("/"));
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name, version }));
    fs.writeFileSync(path.join(directory, "index.js"), "export {};\n");
  }
  return root;
}

function activeArchitecture(): ArchitectureInput {
  return {
    version: 2,
    features: {
      orders: {
        extensions: {
          "backend-integration": true,
          "server-cache": true,
        },
        decisions: { "server-cache-library": "tanstack-query" },
      },
    },
  };
}

function config(root: string, extra = {}) {
  return {
    root,
    architecture: activeArchitecture(),
    paths: { source: "src", features: "src/features", packages: null, tests: null },
    ...extra,
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("atomic library dependency providers", () => {
  it.each(["peerDependencies", "optionalDependencies"] as const)("accepts an allowed %s declaration and a hoisted install for an owner plan", (field) => {
    const root = createRoot();
    const packageRoot = path.join(root, "packages/ui");
    fs.mkdirSync(packageRoot, { recursive: true });
    fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({
      name: "@example/ui", [field]: { "@example/runtime": "^5.0.0" },
    }));
    const installedRoot = path.join(root, "node_modules/@example/runtime");
    fs.mkdirSync(installedRoot, { recursive: true });
    fs.writeFileSync(path.join(installedRoot, "package.json"), JSON.stringify({ name: "@example/runtime", version: "5.2.1" }));
    const packageDefinition = {
      name: "@example/runtime", version: "5.1.0", supportedMajor: 5, manifestFields: [field],
      featureRoles: [], repositoryRoles: [], repositoryNodes: [],
    } as LibraryIntegrationPackage;

    expect(checkLibraryDependencyRequirements({ root, scopes: [{
      manifestPath: path.join(packageRoot, "package.json"), label: "Package ui",
      integrations: [{ id: "example-runtime", label: "Example runtime", packages: [packageDefinition] }],
    }] })).toEqual([]);

    fs.writeFileSync(path.join(installedRoot, "package.json"), JSON.stringify({ name: "@example/runtime", version: "6.0.0" }));
    expect(checkLibraryDependencyRequirements({ root, scopes: [{
      manifestPath: path.join(packageRoot, "package.json"), label: "Package ui",
      integrations: [{ id: "example-runtime", label: "Example runtime", packages: [packageDefinition] }],
    }] }).map(({ ruleId }) => ruleId).sort()).toEqual(["DEPS-009", "DEPS-011"]);
  });

  it("passes when both declared runtime ranges and installed versions support v5", () => {
    const root = createRoot({
      packageVersions: {
        "@tanstack/query-core": "5.104.5",
        "@tanstack/react-query": "5.104.5",
      },
      declared: {
        "@tanstack/query-core": "^5.0.0",
        "@tanstack/react-query": "5.104.5",
      },
    });

    expect(checkLibraryDependencies(config(root))).toEqual([]);
  });

  it("reports a missing declaration and a package that is not installed", () => {
    const root = createRoot({
      packageVersions: { "@tanstack/react-query": "5.104.5" },
      declared: { "@tanstack/react-query": "^5.0.0" },
    });

    const diagnostics = checkLibraryDependencies(config(root));
    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["DEPS-008", "DEPS-012"]);
    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "DEPS-008", location: { file: "package.json" }, evidence: expect.objectContaining({ package: "@tanstack/query-core", kind: "missing-declaration" }) }),
      expect.objectContaining({ ruleId: "DEPS-012", location: { file: "package.json" }, evidence: expect.objectContaining({ package: "@tanstack/query-core", kind: "not-installed" }) }),
    ]));
  });

  it("reports unsupported declarations and installed major versions", () => {
    const root = createRoot({
      packageVersions: {
        "@tanstack/query-core": "4.99.0",
        "@tanstack/react-query": "6.0.0",
      },
      declared: {
        "@tanstack/query-core": "^4.0.0",
        "@tanstack/react-query": "^5.0.0",
      },
    });

    const diagnostics = checkLibraryDependencies(config(root));
    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["DEPS-009", "DEPS-009", "DEPS-010", "DEPS-011"]);
    expect(diagnostics.find(({ ruleId, evidence }) => ruleId === "DEPS-010" && evidence && typeof evidence === "object" && "package" in evidence && evidence.package === "@tanstack/query-core")?.message).toContain("unsupported range \"^4.0.0\"");
    expect(diagnostics.find(({ ruleId, evidence }) => ruleId === "DEPS-009" && evidence && typeof evidence === "object" && "package" in evidence && evidence.package === "@tanstack/query-core")?.message).toContain("installed version is 4.99.0");
    expect(diagnostics.find(({ ruleId, evidence }) => ruleId === "DEPS-009" && evidence && typeof evidence === "object" && "package" in evidence && evidence.package === "@tanstack/react-query")?.message).toContain("installed version is 6.0.0");
    expect(diagnostics.find(({ ruleId, evidence }) => ruleId === "DEPS-011" && evidence && typeof evidence === "object" && "package" in evidence && evidence.package === "@tanstack/react-query")?.message).toContain("does not include the resolved installed version 6.0.0");
  });

  it("reports a declared range that does not include the installed v5 version", () => {
    const root = createRoot({
      packageVersions: {
        "@tanstack/query-core": "5.104.5",
        "@tanstack/react-query": "5.104.5",
      },
      declared: {
        "@tanstack/query-core": "^5.0.0",
        "@tanstack/react-query": "~5.0.0",
      },
    });

    const diagnostics = checkLibraryDependencies(config(root));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toContain("does not include the resolved installed version 5.104.5");
  });

  it("rejects declared ranges that include unsupported majors beyond sampled endpoints", () => {
    const root = createRoot({
      packageVersions: {
        "@tanstack/query-core": "5.104.5",
        "@tanstack/react-query": "5.104.5",
      },
      declared: {
        "@tanstack/query-core": "^5.0.0 || ^7.0.0",
        "@tanstack/react-query": ">=5.0.0 <5.2.0 || >=6.1.0 <6.2.0",
      },
    });

    const diagnostics = checkLibraryDependencies(config(root));
    expect(diagnostics.map(({ ruleId }) => ruleId)).toEqual(["DEPS-010", "DEPS-010", "DEPS-011"]);
    expect(diagnostics[0].message).toContain('unsupported range "^5.0.0 || ^7.0.0"');
    expect(diagnostics[1].message).toContain('unsupported range ">=5.0.0 <5.2.0 || >=6.1.0 <6.2.0"');
  });

  it("keeps prerelease versions outside the stable v5 support contract", () => {
    const root = createRoot({
      packageVersions: {
        "@tanstack/query-core": "5.104.5-beta.1",
        "@tanstack/react-query": "5.104.5",
      },
      declared: {
        "@tanstack/query-core": "5.104.5-beta.1",
        "@tanstack/react-query": "^5.0.0",
      },
    });

    const diagnostics = checkLibraryDependencies(config(root));
    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["DEPS-009", "DEPS-010"]);
    expect(diagnostics.find(({ ruleId }) => ruleId === "DEPS-009")?.message).toContain("only stable v5 releases are supported");
  });

  it("uses the nearest workspace manifest and resolves installed packages from its ancestors", () => {
    const root = createRoot({
      packageVersions: {
        "@tanstack/query-core": "5.104.5",
        "@tanstack/react-query": "5.104.5",
      },
    });
    const workspace = path.join(root, "packages/client");
    fs.mkdirSync(path.join(workspace, "src/features/orders"), { recursive: true });
    fs.mkdirSync(path.join(workspace, "src/app"), { recursive: true });
    fs.writeFileSync(path.join(workspace, "package.json"), JSON.stringify({
      name: "@example/client",
      dependencies: {
        "@tanstack/query-core": "^5.104.5",
        "@tanstack/react-query": "^5.104.5",
      },
    }));

    const diagnostics = checkLibraryDependencies(config(root, {
      paths: {
        source: "packages/client/src",
        features: "packages/client/src/features",
        packages: null,
        tests: null,
      },
    }));
    expect(diagnostics).toEqual([]);
  });

  it("does not require packages when no feature selects the integration", () => {
    const root = createRoot();

    expect(checkLibraryDependencies(config(root, {
      architecture: { version: 2 },
    }))).toEqual([]);
  });

  it.each([["package.json"], ["**/package.json"]])("honors global ignores %j", (ignore) => {
    const root = createRoot();
    expect(checkLibraryDependencies(config(root, { ignores: [ignore] }))).toEqual([]);
  });

  it("honors disabled controls, severity, and exceptions", () => {
    const root = createRoot();
    expect(checkLibraryDependencies(config(root, {
      rules: { "DEPS-008": false, "DEPS-009": false, "DEPS-010": false, "DEPS-011": false, "DEPS-012": false },
    }))).toEqual([]);
    expect(checkLibraryDependencies(config(root, {
      rules: { "DEPS-008": { severity: "warning" } },
    }))[0].severity).toBe("warning");
    expect(checkLibraryDependencies(config(root, {
      rules: { "DEPS-008": { exceptions: ["package.json"] } },
    })).every(({ ruleId }) => ruleId !== "DEPS-008")).toBe(true);
  });
});
