/*
 * @scenario-id monoatlas-analyzer-analysis-package-inspection
 * @targets package:analyzer
 * @scenario projects custom layered package roots and semantic reviews without feature choices or execution
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: projects custom layered package roots and semantic reviews without feature choices or execution
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { inspectRepositoryPath } from "@monoatlas/analyzer";
import { inspectRepositoryModelPath } from "@monoatlas/analyzer/architecture";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const roots: string[] = [];

interface PackageFixture {
  name?: string;
  enabled?: boolean;
  layout?: "layered" | "flat" | "auto";
  layers?: { domain?: string; application?: string };
  allowedDependencies?: string[];
}

function fixture({ packages = {}, rules = {}, applications }: {
  packages?: Record<string, PackageFixture>;
  rules?: Record<string, boolean | { exceptions: string[] }>;
  applications?: Record<string, never>;
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-inspection-"));
  roots.push(root);
  const config = explicitFixtureConfig({
    ...(applications ? { applications } : {}),
    paths: { source: "client/src", features: "client/src/features", packages: "packages", tests: null, tsconfig: null },
    architecture: { profile: "feature-layered", version: 2, extensions: {}, decisions: {}, features: {} },
    rules,
  });
  for (const [packageRoot, declaration] of Object.entries(packages)) {
    const id = packageRoot === "." ? "root-package" : packageRoot.split("/").filter(Boolean).join("-");
    config.workspaces[id] = { root: packageRoot, manifest: packageRoot === "." ? "package.json" : `${packageRoot}/package.json` };
    config.packages[id] = {
      workspaceId: id,
      name: declaration.name ?? `@acme/${id}`,
      capabilities: ["browser", "node"],
      contract: { kind: "pure", distribution: "source", entries: {
        ".": { source: "src/index.js", capabilities: ["browser", "node"], kind: "runtime" },
      } },
      policy: {
        enabled: declaration.enabled ?? true,
        layout: declaration.layout ?? "flat",
        layers: {
          domain: "src/domain", application: "src/application", infrastructure: "src/infrastructure",
          ui: "src/ui", composition: "src/composition", ...declaration.layers,
        },
        sourceEntrypoints: [],
        allowedDependencies: declaration.allowedDependencies ?? null,
        enforcePublicImports: true,
        typeLocality: false,
      },
    };
  }
  fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
  fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("Inspection must not execute repository code");\n');
  return root;
}

function writePackage(root: string, relative: string, name: string, files: Record<string, string> = {}) {
  const packageRoot = path.join(root, relative);
  fs.mkdirSync(packageRoot, { recursive: true });
  fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({ name, version: "1.0.0", exports: "./index.js" }));
  for (const [file, contents] of Object.entries(files)) {
    const target = path.join(packageRoot, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("package repository path inspection", () => {
  it("projects custom layered package roots and semantic reviews without feature choices or execution", () => {
    const packagePath = "packages/domain-kit";
    const root = fixture({ packages: { [packagePath]: {
      name: "@acme/domain-kit",
      layout: "layered",
      layers: { domain: "src/model", application: "src/use-cases" },
      allowedDependencies: ["date-fns"],
    } }, rules: { "BOUNDARY-010": false, "BOUNDARY-045": { exceptions: [`${packagePath}/src/model`] } } });
    writePackage(root, packagePath, "@acme/domain-kit", {
      "src/model/order.ts": "export {};\n",
      "src/use-cases/submit-order.ts": "export {};\n",
    });

    const before = fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8");
    const result = inspectRepositoryPath({ root, target: `${packagePath}/src/model` });
    const authoredConfig: unknown = JSON.parse(before);
    const pureResult = inspectRepositoryModelPath(authoredConfig, `${packagePath}/src/model`);

    expect(result).toMatchObject({
      status: "declared",
      package: { status: "declared", enabled: true, capabilities: ["browser", "node"], layout: "layered",
        roles: { domain: "src/model", application: "src/use-cases" }, roleActivation: "observed",
        contract: { kind: "pure", distribution: "source", entries: { ".": { source: "src/index.js", capabilities: ["browser", "node"], kind: "runtime" } } } },
      node: { owner: "@acme/domain-kit", role: "domain", path: `${packagePath}/src/model` },
      options: { apiVersion: "monoatlas.package-architecture-options/v1",
        decisions: [{ id: "ports-and-adapters", scope: "package", current: { value: false } },
          { id: "ports-and-adapters-layout", scope: "package", current: { value: null } }] },
      analysis: { status: "not-run" },
      ruleApplications: expect.arrayContaining([
        expect.objectContaining({ ruleId: "BOUNDARY-010", controls: expect.objectContaining({ enabled: false }) }),
        expect.objectContaining({ ruleId: "BOUNDARY-045", controls: expect.objectContaining({ exceptions: [`${packagePath}/src/model`] }) }),
      ]),
    });
    expect(result.context?.reviews).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "package-consumer-contract" }),
      expect.objectContaining({ id: "domain-responsibility-review-0" }),
    ]));
    expect(pureResult.context?.reviews).toEqual(result.context?.reviews);
    expect(pureResult.context?.reviews.map(({ id }) => id)).toContain("domain-responsibility-review-0");
    expect(result.context?.decisions).toEqual([]);
    expect(result.context?.presets).toEqual([]);
    expect(result.ruleApplications.every(({ execution }) => execution.status === "not-run")).toBe(true);
    expect(result.coverage?.rules.find(({ ruleId }) => ruleId === "BOUNDARY-010")?.configuration.enabled).toBe(false);
    expect(result.coverage?.rules.find(({ ruleId }) => ruleId === "BOUNDARY-045")?.status).toBe("excepted");
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(before);
  });

  it("reports flat and auto package identities while activating only real layered auto roots", () => {
    const root = fixture({ packages: {
      "packages/flat-lib": { layout: "flat" },
      "packages/auto-layered": { layout: "auto" },
      "packages/auto-flat": { layout: "auto" },
    } });
    writePackage(root, "packages/flat-lib", "@acme/flat-lib", { "index.js": "export {};\n" });
    writePackage(root, "packages/auto-layered", "@acme/auto-layered", {
      "src/domain/value.ts": "export {};\n", "src/application/run.ts": "export {};\n",
    });
    writePackage(root, "packages/auto-flat", "@acme/auto-flat", { "src/domain/value.ts": "export {};\n" });

    const flat = inspectRepositoryPath({ root, target: "packages/flat-lib" });
    const activeAuto = inspectRepositoryPath({ root, target: "packages/auto-layered/src/domain" });
    const inactiveAuto = inspectRepositoryPath({ root, target: "packages/auto-flat/src/domain" });

    expect(flat.package).toMatchObject({ status: "declared", capabilities: ["browser", "node"], layout: "flat", roles: {}, roleActivation: "observed" });
    expect(flat.context?.reviews.map(({ id }) => id)).toContain("package-consumer-contract");
    expect(flat.context?.reviews.map(({ id }) => id)).not.toContain("domain-responsibility-review-0");
    expect(activeAuto.package).toMatchObject({ status: "declared", layout: "auto", roles: expect.objectContaining({ domain: "src/domain" }), roleActivation: "observed" });
    expect(inactiveAuto.package).toMatchObject({ status: "declared", layout: "auto", roles: {}, roleActivation: "observed" });
  });

  it("uses the deepest nested package as owner and reports disabled package policy without applications", () => {
    const root = fixture({ applications: {}, packages: {
      ".": { name: "@acme/parent", layout: "layered", layers: { domain: "src/domain" } },
      "packages/nested": { name: "@acme/nested", enabled: false, layout: "layered" },
    } });
    writePackage(root, ".", "@acme/parent", { "src/domain/root.ts": "export {};\n" });
    writePackage(root, "packages/nested", "@acme/nested", { "src/domain/inner.ts": "export {};\n" });

    const outer = inspectRepositoryPath({ root, target: "src/domain" });
    const nested = inspectRepositoryPath({ root, target: "packages/nested" });

    expect(outer.package).toMatchObject({ status: "declared", layout: "layered", roles: expect.objectContaining({ domain: "src/domain" }) });
    expect(outer.node).toMatchObject({ owner: "@acme/parent", path: "src/domain" });
    expect(outer.context?.reviews.map(({ id }) => id)).toEqual(["package-consumer-contract"]);
    expect(nested.node).toMatchObject({ owner: "@acme/nested", path: "packages/nested" });
    expect(nested.package).toMatchObject({ status: "declared", enabled: false, layout: "layered", roles: {} });
    expect(nested.context?.rules).toEqual([]);
    expect(nested.context?.reviews).toEqual([]);
    expect(nested.ruleApplications).toEqual([]);
    expect(nested.analysis.status).toBe("not-run");
  });
});
