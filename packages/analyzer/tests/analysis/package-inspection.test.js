import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inspectRepositoryPath } from "@repoatlas/analyzer";
import { explicitFixtureConfig } from "../support/explicit-fixture-config.js";

const roots = [];

function fixture({ packages = {}, rules = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-package-inspection-"));
  roots.push(root);
  const config = explicitFixtureConfig({
    paths: { source: "client/src", features: "client/src/features", packages: "packages", tests: null, tsconfig: null },
    architecture: { profile: "feature-layered", version: 2, extensions: {}, decisions: {}, features: {} },
    packagePolicy: { enabled: true, defaultLayout: "layered", packages },
    rules,
  });
  fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
  fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
  fs.writeFileSync(path.join(root, ".repoatlas/index.js"), 'throw new Error("Inspection must not execute repository code");\n');
  return root;
}

function writePackage(root, relative, name, files = {}) {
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
      layout: "layered",
      layers: { domain: "src/model", application: "src/use-cases" },
      allowedDependencies: ["date-fns"],
    } }, rules: { "BOUNDARY-001": false, "BOUNDARY-011": { exceptions: [`${packagePath}/src/model`] } } });
    writePackage(root, packagePath, "@acme/domain-kit", {
      "src/model/order.ts": "export {};\n",
      "src/use-cases/submit-order.ts": "export {};\n",
    });

    const before = fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8");
    const result = inspectRepositoryPath({ root, target: `${packagePath}/src/model` });

    expect(result).toMatchObject({
      status: "declared",
      package: { name: "@acme/domain-kit", path: packagePath, layout: "layered", role: "domain",
        boundary: `${packagePath}/src/model`, enabled: true, enforcePublicImports: true, allowedDependencies: ["date-fns"] },
      node: { owner: "@acme/domain-kit", role: "domain", path: `${packagePath}/src/model` },
      feature: null,
      options: null,
      analysis: { status: "not-run" },
      applications: { apiVersion: "repoatlas.rule-applications/v1" },
    });
    expect(result.context.reviews).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "package-consumer-contract" }),
      expect.objectContaining({ id: "domain-responsibility-review-0" }),
    ]));
    expect(result.context.decisions).toEqual([]);
    expect(result.context.presets).toEqual([]);
    expect(result.applications.applications.some(({ owner }) => owner === "example")).toBe(false);
    expect(result.applications.applications.every(({ execution }) => execution.status === "not-run")).toBe(true);
    expect(result.coverage.analysis.status).toBe("not-run");
    expect(result.coverage.rules.find(({ ruleId }) => ruleId === "BOUNDARY-001").configuration.enabled).toBe(false);
    expect(result.coverage.rules.find(({ ruleId }) => ruleId === "BOUNDARY-011").status).toBe("excepted");
    expect(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")).toBe(before);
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

    expect(flat.package).toMatchObject({ name: "@acme/flat-lib", layout: "flat", role: null, boundary: "packages/flat-lib" });
    expect(flat.context.reviews.map(({ id }) => id)).toContain("package-consumer-contract");
    expect(activeAuto.package).toMatchObject({ name: "@acme/auto-layered", layout: "auto", role: "domain" });
    expect(inactiveAuto.package).toMatchObject({ name: "@acme/auto-flat", layout: "auto", role: null });
  });

  it("uses the deepest nested package as owner and reports disabled package policy without applications", () => {
    const root = fixture({ packages: {
      "packages/parent": { layout: "layered" },
      "packages/parent/src/domain/nested": { enabled: false, layout: "layered" },
    } });
    writePackage(root, "packages/parent", "@acme/parent", { "src/domain/root.ts": "export {};\n" });
    writePackage(root, "packages/parent/src/domain/nested", "@acme/nested", { "src/domain/inner.ts": "export {};\n" });

    const outer = inspectRepositoryPath({ root, target: "packages/parent/src/domain" });
    const nested = inspectRepositoryPath({ root, target: "packages/parent/src/domain/nested" });

    expect(outer.package).toMatchObject({ name: "@acme/parent", path: "packages/parent", role: "domain" });
    expect(outer.applications.applications.find(({ ruleId }) => ruleId === "BOUNDARY-011").target.excludedPaths)
      .toContain("packages/parent/src/domain/nested");
    expect(nested.package).toMatchObject({ name: "@acme/nested", path: "packages/parent/src/domain/nested", role: null, enabled: false });
    expect(nested.context.rules).toEqual([]);
    expect(nested.context.reviews).toEqual([]);
    expect(nested.applications.applications).toEqual([]);
    expect(nested.coverage.analysis.status).toBe("not-run");
  });
});
