/*
 * @scenario-id monoatlas-analyzer-providers-decision-structure
 * @targets package:analyzer
 * @scenario does not require optional %s presentation model or starter files
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: does not require optional %s presentation model or starter files
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkReferenceStructure } from "#src/features/analysis/composition/operations/reference-structure.js";
import type { ArchitectureInput } from "#src/features/architecture/index.js";

const roots: string[] = [];
const paths = { source: "src", features: "src/features", packages: null, tests: null };

function createRoot(featureNames = ["orders"]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-decision-structure-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src/app"), { recursive: true });
  fs.mkdirSync(path.join(root, "src/shared"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/app/main.ts"), 'import "../shared/ui/styles/globals.css";\n');
  fs.mkdirSync(path.join(root, "src/shared/ui/styles"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/shared/ui/styles/globals.css"), ":root { color-scheme: light; }\n");
  fs.mkdirSync(path.join(root, "src/shared/http"), { recursive: true });
  fs.mkdirSync(path.join(root, "src/features"), { recursive: true });
  for (const name of featureNames) {
    const feature = path.join(root, "src/features", name);
    fs.mkdirSync(feature, { recursive: true });
    fs.writeFileSync(path.join(feature, "index.ts"), "export {};\n");
  }
  return root;
}

function check(root: string, architecture: ArchitectureInput = { version: 2 }) {
  return checkReferenceStructure({ root, architecture, paths });
}

function mkdir(root: string, relative: string) {
  fs.mkdirSync(path.join(root, relative), { recursive: true });
}

function writeSharedHttpClient(root: string) {
  const file = path.join(root, "src/shared/http/client.ts");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "export {};\n");
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("STRUCTURE-004 decision-composed reference provider", () => {
  it.each(["directory", "colocated"])("does not require optional %s presentation model or starter files", (placement) => {
    const root = createRoot();
    expect(check(root, { version: 2, decisions: { "ui-model": placement, "ui-hooks": "directory" } })).toEqual([]);
    expect(fs.existsSync(path.join(root, "src/features/orders/ui/model"))).toBe(false);
    expect(fs.existsSync(path.join(root, "src/features/orders/ui/hooks"))).toBe(false);
  });

  it("requires selected extension folders only; disabled API and state extensions add no requirements", () => {
    const root = createRoot();
    expect(check(root)).toEqual([]);

    mkdir(root, "src/features/orders/infrastructure");
    mkdir(root, "src/features/orders/application");
    expect(check(root, { version: 2 })).toEqual([]);
    const diagnostics = check(root, {
      version: 2,
      extensions: { "backend-integration": true, "client-state": true },
    });
    expect(diagnostics.map(({ location }) => location?.file)).toContain("src/features/orders/infrastructure/api");
    expect(diagnostics.map(({ location }) => location?.file)).toContain("src/features/orders/application/state");

    mkdir(root, "src/features/orders/infrastructure/api");
    mkdir(root, "src/features/orders/application/state/store");
    writeSharedHttpClient(root);
    const selected = check(root, {
      version: 2,
      extensions: { "backend-integration": true, "client-state": true },
    });
    expect(selected).toEqual([]);
  });

  it("reports a missing selected folder with the extension provenance", () => {
    const root = createRoot();
    mkdir(root, "src/features/orders/infrastructure");
    const diagnostics = check(root, {
      version: 2,
      extensions: { "backend-integration": true },
    });
    const missing = diagnostics.find(({ location }) => location?.file === "src/features/orders/infrastructure/api");
    expect(missing).toMatchObject({
      ruleId: "STRUCTURE-004",
      severity: "error",
      certainty: "deterministic",
      evidence: {
        expected: "directory",
        provenance: expect.arrayContaining([
          expect.objectContaining({ kind: "extension", id: "backend-integration", source: "configuration", enabled: true }),
        ]),
      },
    });
    expect(missing?.message).toContain('Selected extension "backend-integration"');
  });

  it("treats an API directory as undeclared while backend integration is disabled", () => {
    const root = createRoot();
    mkdir(root, "src/features/orders/infrastructure/api");
    const diagnostics = check(root);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location?.file).toBe("src/features/orders/infrastructure/api");
    expect(diagnostics[0].message).toContain("architecture.features.orders.extensions.backend-integration: true");
    expect(diagnostics[0].message).not.toContain("Declared children are storage");
  });

  it("requires the API boundary without requiring organizational subdirectories", () => {
    const root = createRoot();
    const feature = "src/features/orders";
    for (const directory of [
      `${feature}/infrastructure/api/read`,
      `${feature}/infrastructure/api/write`,
      `${feature}/infrastructure/api/dto`,
      `${feature}/infrastructure/api/mappers`,
      `${feature}/application/read`,
      `${feature}/application/write`,
    ]) mkdir(root, directory);

    const architecture: ArchitectureInput = {
      version: 2,
      extensions: { "backend-integration": true },
      decisions: {
        "api-operations": "read-write",
        "api-contracts": "dto",
        "use-case-organization": "read-write",
      },
    };
    writeSharedHttpClient(root);
    expect(check(root, architecture)).toEqual([]);

    fs.rmSync(path.join(root, feature, "application/read"), { recursive: true, force: true });
    const diagnostics = check(root, architecture);
    expect(diagnostics.map(({ location }) => location?.file)).not.toContain(`${feature}/application/read`);
    expect(diagnostics.map(({ location }) => location?.file)).not.toContain(`${feature}/infrastructure/api/read`);
  });

  it("applies feature overrides only to their named feature without requiring organizational directories", () => {
    const root = createRoot(["orders", "billing"]);
    for (const directory of [
      "src/features/orders/infrastructure/api/read",
      "src/features/orders/infrastructure/api/write",
      "src/features/billing/infrastructure",
    ]) mkdir(root, directory);
    writeSharedHttpClient(root);
    const diagnostics = check(root, {
      version: 2,
      features: {
        orders: {
          extensions: { "backend-integration": true },
          decisions: { "api-operations": "read-write" },
        },
      },
    });
    expect(diagnostics).toEqual([]);

    fs.rmSync(path.join(root, "src/features/orders/infrastructure/api/read"), { recursive: true, force: true });
    const missing = check(root, {
      version: 2,
      features: {
        orders: { extensions: { "backend-integration": true }, decisions: { "api-operations": "read-write" } },
      },
    });
    expect(missing).toEqual([]);
  });

  it("does not require illustrative gateway or selector files inside the selected directory", () => {
    const root = createRoot();
    mkdir(root, "src/features/orders/infrastructure/api");
    mkdir(root, "src/features/orders/application/state/store");
    mkdir(root, "src/features/orders/application/state/selectors");
    writeSharedHttpClient(root);
    const diagnostics = check(root, {
      version: 2,
      extensions: { "backend-integration": true, "client-state": true },
      decisions: { "state-selectors": "directory" },
    });
    expect(diagnostics).toEqual([]);
    expect(fs.existsSync(path.join(root, "src/features/orders/infrastructure/api/gateway.ts"))).toBe(false);
    expect(fs.existsSync(path.join(root, "src/features/orders/application/state/selectors/selectors.ts"))).toBe(false);
  });

  it("does not require an empty organizational selector directory when selected", () => {
    const root = createRoot();
    mkdir(root, "src/features/orders/application/state/store");
    const diagnostics = check(root, {
      version: 2,
      extensions: { "client-state": true },
      decisions: { "state-selectors": "directory" },
    });
    expect(diagnostics).toEqual([]);
  });

  it("does not require optional provider or hook directories for selected state modules", () => {
    const root = createRoot();
    mkdir(root, "src/features/orders/application/state/store");
    mkdir(root, "src/features/orders/ui/state/store");
    mkdir(root, "src/features/orders/application/state/workflows");
    mkdir(root, "src/features/orders/ui/providers");
    mkdir(root, "src/features/orders/ui/hooks");

    const diagnostics = check(root, {
      version: 2,
      extensions: { "client-state": true, "ui-state": true, "workflow-state": true },
    });

    for (const owner of ["application-state", "ui-state", "workflow-state"]) {
      expect(diagnostics.map(({ location }) => location?.file)).not.toContain(`src/features/orders/ui/providers/${owner}`);
    }
    for (const owner of ["application-state", "ui-state", "workflow-state"]) {
      expect(diagnostics.map(({ location }) => location?.file)).not.toContain(`src/features/orders/ui/hooks/${owner}`);
    }
  });
});
