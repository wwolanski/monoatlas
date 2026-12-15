/*
 * @scenario-id monoatlas-analyzer-feature-layers
 * @targets package:analyzer
 * @scenario Repeated package layers use the same boundaries in inspection and lint.
 * @flow Declare two features and a nested package, then resolve roles and rule applications.
 * @expect Each concrete role is owned by the nearest package and covered once.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { normalizePackagePolicy } from "#src/features/configuration/domain/package-policy.js";
import { packageRoleContext } from "#src/features/repository/composition/operations/observations.js";
import { packageRoleContexts } from "#src/features/repository/infrastructure/observation/package-context.js";
import { authorRepositoryConfiguration, inspectRepositoryModelPath, packageArchitecturePaths, packageLayerDefaults, resolveRuleApplications, validateRepositoryModelConfig } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function featurePackage() {
  const config = repositoryModelConfig({ apps: [], servers: [], unmanaged: [] });
  const policy = config.packages.domain.policy;
  policy.layout = "layered";
  policy.layers.domain = "src/features/{feature}/domain";
  policy.layers.application = "src/features/{feature}/application";
  return config;
}

function nodeId(node: unknown): string {
  if (node === null || typeof node !== "object" || !("nodeId" in node) || typeof node.nodeId !== "string") {
    throw new Error("Package inspection should return a concrete architecture node ID.");
  }
  return node.nodeId;
}

describe("feature-first package layers", () => {
  it("keeps feature choices explicit and checks templates in both configuration readers", () => {
    const config = featurePackage();
    const policy = config.packages.domain.policy;
    policy.layers = packageLayerDefaults(true);
    policy.features = { orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" } };
    const authored = authorRepositoryConfiguration(config);
    expect(validateRepositoryModelConfig(authored)).toEqual([]);
    const inspection = inspectRepositoryModelPath(authored, "packages/domain/src/features/orders");
    if (!inspection.node || !inspection.package || !inspection.ownerChoices) throw new Error("Package inspection should resolve its feature node and choices.");
    expect(inspection.node.path).toBe("packages/domain/src/features/orders");
    expect(inspection.package.roles.application).toBe("src/features/orders/application");
    expect(packageArchitecturePaths(policy).map(({ path }) => path)).toContain("src/features/orders/infrastructure/adapters/in");
    expect(inspection.ownerChoices.choices.map(({ path }) => path)).toContain(
      "packages.domain.architecture.features.orders.decisions.ports-and-adapters-layout");
    const authoredFeature = authored.packages.domain.architecture.features?.orders;
    if (!authoredFeature) throw new Error("Authored package configuration should include the orders feature.");
    Reflect.deleteProperty(authoredFeature.decisions, "ports-and-adapters-layout");
    expect(validateRepositoryModelConfig(authored)).toContainEqual(expect.objectContaining({ code: "required" }));
    const normalize = () => normalizePackagePolicy({ packages: { "packages/domain": policy } }, "packages");
    expect(normalize().packages["packages/domain"].features).toEqual(policy.features);
    policy.layers.infrastructure = "src/modules/{feature}/infra";
    expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({ code: "invalid-package-features" }));
    expect(normalize).toThrow(/same .* directory/);
    policy.layers = packageLayerDefaults(true);
    policy.portsAndAdapters = true;
    policy.portsAndAdaptersLayout = "flat";
    expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({ code: "invalid-package-features" }));
    expect(normalize).toThrow(/each package feature/);
  });

  it("uses a single feature segment and reports concrete node identities", () => {
    const config = featurePackage();
    const inspect = (file: string) => inspectRepositoryModelPath(config, `packages/domain/src/${file}`);
    const orders = inspect("features/orders/domain/model.js");
    const payments = inspect("features/payments/domain");
    expect(orders.node).toMatchObject({ role: "domain", path: "packages/domain/src/features/orders/domain" });
    expect(nodeId(payments.node)).not.toBe(nodeId(orders.node));
    expect(inspect("features/orders/application/ports/out/store.js").role).toBe("application");
    expect(inspect("features/deep/orders/domain/model.js").role).toBeNull();
    expect(inspect("features/domain/model.js").role).toBeNull();
    expect(inspect("public/index.js").role).toBeNull();
  });

  it("collects each feature root once and preserves exclusions without claiming nested packages", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-layers-"));
    roots.push(root);
    const pkg = "packages/domain";
    const features = `${pkg}/src/features`;
    const nested = `${features}/orders/domain/nested`;
    for (const name of ["orders", "payments", "foreign", ".cache", "node_modules"]) {
      fs.mkdirSync(path.join(root, features, name, "domain"), { recursive: true });
    }
    fs.mkdirSync(path.join(root, nested));
    for (const [directory, name] of [[pkg, "domain"], [nested, "nested"], [`${features}/foreign`, "foreign"]]) {
      fs.writeFileSync(path.join(root, directory, "package.json"), JSON.stringify({ name }));
    }
    const settings = { paths: { packages: "packages" }, packagePolicy: { packages: { [pkg]: featurePackage().packages.domain.policy } } };
    const roles = packageRoleContexts(settings, root);
    const paths = [`${features}/orders/domain`, `${features}/payments/domain`];
    expect(roles.map((entry) => entry.path)).toEqual(paths);
    expect(packageRoleContext(`${paths[0]}/model.js`, settings, root)).toMatchObject({ role: "domain", excludedPaths: [nested] });
    expect(packageRoleContext(`${features}/foreign/domain/model.js`, settings, root)).toBeNull();
    const ruleRoles = roles.map((role) => ({ ...role, layout: role.layout === "auto" ? "auto" as const : "layered" as const }));
    const { applications } = resolveRuleApplications({ packageRoles: ruleRoles });
    expect(applications.filter(({ ruleId }) => ruleId === "BOUNDARY-011")).toMatchObject([
      { target: { paths, excludedPaths: [nested] } },
    ]);
  });

  it.each([
    ["layered", "src/features/{feature}/", "invalid-path"],
    ["layered", "src/features/{feature}/.", "invalid-path"],
    ["layered", "./{feature}/domain", "invalid-path"],
    ["layered", "src/{feature}/{feature}/domain", "invalid-path"],
    ["layered", "src/features/*/domain", "invalid-path"],
    ["auto", "src/features/{feature}/domain", "invalid-path"],
    ["layered", "src/features/orders/application/internal", "overlapping-roles"],
  ] as const)("rejects invalid %s declarations for %s in both readers", (layout, directory, code) => {
    const config = featurePackage();
    const policy = config.packages.domain.policy;
    policy.layout = layout;
    policy.layers.domain = directory;
    expect(validateRepositoryModelConfig(config)).toContainEqual(expect.objectContaining({ code }));
    expect(() => normalizePackagePolicy({ packages: { "packages/domain": policy } }, "packages")).toThrow(TypeError);
  });
});
