/*
 * @scenario-id monoatlas-analyzer-config-import-boundary-policies
 * @targets package:analyzer
 * @scenario validates the canonical catalog and rejects malformed policy data
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: validates the canonical catalog and rejects malformed policy data
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createImportBoundaryPolicies } from "#src/features/analysis/infrastructure/eslint/import-boundary-policies.js";
import {
  createImportBoundaryEvaluator,
  evaluateImportBoundaryPolicies,
  importBoundaryPolicyCatalog,
  validateImportBoundaryCatalog,
} from "#src/features/architecture/domain/import-boundary-policies.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

import { createFixtureConfig } from "../../support/create-config.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const source = "client/src";
const paths: Record<string, (owner: string) => string> = {
  "feature-domain": (owner) => `features/${owner}/business/value.js`,
  "feature-application": (owner) => `features/${owner}/usecases/value.js`,
  "feature-infrastructure": (owner) => `features/${owner}/adapters/value.js`,
  "feature-ui": (owner) => `features/${owner}/ui/value.js`,
  "feature-composition": (owner) => `features/${owner}/wiring/value.js`,
  "feature-module": (owner) => `features/${owner}/index.js`,
  shared: () => "shared/helpers/value.js",
  "shared-domain": () => "shared/domain/value.js",
  "shared-pure": () => "shared/lib/value.js",
  "shared-ui": () => "shared/ui/value.js",
  "shared-transport": () => "shared/http/value.js",
  "app-composition": () => "app/value.js",
  "src-support": () => "support/value.js",
  "test-only": () => "tests/fixtures/value.js",
};

function writeFixture(relativePath: string) {
  const filename = path.join(root, source, relativePath);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, "export const value = 1;\n");
}

let baseConfig!: Record<string, unknown> & { rules: Record<string, unknown> };
let configuredEslint!: ESLint;
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-import-boundaries-"));
  for (const type of Object.keys(paths)) {
    if (type === "test-only") continue;
    for (const owner of ["orders", "billing"]) writeFixture(paths[type](owner));
  }
  for (const owner of ["orders", "billing"]) writeFixture(`features/${owner}/index.js`);
  const testFixture = path.join(root, paths["test-only"]("repository"));
  fs.mkdirSync(path.dirname(testFixture), { recursive: true });
  fs.writeFileSync(testFixture, "export const value = 1;\n");
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "import-boundary-fixture", type: "module" }));
  fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({
    compilerOptions: { allowJs: true, baseUrl: ".", paths: { "@/*": [`${source}/*`] } },
    include: [`${source}/**/*`],
  }));
  baseConfig = {
    root,
    featureNames: ["orders", "billing"],
    architecture: { profile: "feature-layered", version: 2, layers },
    paths: { source, features: `${source}/features`, packages: null, tests: "tests", tsconfig: "tsconfig.json" },
    typescript: { manifest: [] },
    rules: { "BOUNDARY-007": { options: { entrypoints: ["index.js"] } } },
  };
  configuredEslint = eslintFor();
});

const layers = { domain: "business", application: "usecases", infrastructure: "adapters", ui: "ui", composition: "wiring" };
function eslintFor(config: Record<string, unknown> = baseConfig) {
  return new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: createFixtureConfig({ config }),
  });
}

function caseFor(policy: typeof importBoundaryPolicyCatalog.policies[number], fromType: string, toType: string) {
  const sourceOwner = policy.owner === "other-feature" ? "orders" : "orders";
  const targetOwner = policy.owner === "other-feature"
    ? "billing"
    : ["feature-domain", "feature-application", "feature-infrastructure", "feature-ui", "feature-composition", "feature-module"].includes(fromType)
      ? sourceOwner
      : "billing";
  return {
    name: `${policy.id}: ${fromType} -> ${toType}`,
    fromType,
    toType,
    from: paths[fromType](sourceOwner),
    to: paths[toType](targetOwner),
    fromOwner: ["feature-domain", "feature-application", "feature-infrastructure", "feature-ui", "feature-composition", "feature-module"].includes(fromType) ? sourceOwner : "repository",
    toOwner: ["feature-domain", "feature-application", "feature-infrastructure", "feature-ui", "feature-composition", "feature-module"].includes(toType) ? targetOwner : "repository",
    dependencyKind: policy.dependencyKind ?? "import",
    fromPublicApi: Boolean(policy.fromPublicApi),
    targetPublicApi: toType === "feature-module",
    owner: policy.owner,
  };
}

const genericRolePolicy = importBoundaryPolicyCatalog.policies.find((policy) =>
  policy.ruleId === "BOUNDARY-001" && policy.dependencyKind === undefined,
)!;
const policyCases = [
  ...importBoundaryPolicyCatalog.policies.flatMap((policy) =>
  policy.from.flatMap((fromType) =>
    policy.to.flatMap((toType) => {
      if (fromType === "*") return [caseFor(policy, "feature-domain", toType)];
      return [caseFor(policy, fromType, toType)];
    }),
  ),
  ),
  {
    ...caseFor(genericRolePolicy, genericRolePolicy.from[0], genericRolePolicy.to[0]),
    dependencyKind: "export",
    name: `${genericRolePolicy.id}: re-export`,
  },
];
async function lintCase(eslint: ESLint, entry: ReturnType<typeof caseFor>) {
  const sourceFilename = path.join(root, source, entry.from);
  const targetSpecifier = entry.toType === "test-only"
    ? path.relative(path.dirname(sourceFilename), path.join(root, entry.to))
    : `@/${entry.to}`;
  const specifier = entry.toType === "test-only" && !targetSpecifier.startsWith(".")
    ? `./${targetSpecifier}`
    : targetSpecifier;
  const code = entry.dependencyKind === "export"
    ? `export { value } from '${specifier}';\n`
    : `import '${specifier}';\n`;
  const [result] = await eslint.lintText(code, { filePath: sourceFilename });
  return result.messages.filter(({ messageId }) => /^(?:BOUNDARY|API)-\d{3}$/.test(messageId ?? ""));
}

describe("structural import policy catalog", () => {
  it("validates the canonical catalog and rejects malformed policy data", () => {
    expect(validateImportBoundaryCatalog()).toBe(importBoundaryPolicyCatalog);
    const registeredRuleIds = new Set(Object.values(lintMessageRegistry.architecture).map(({ code }) => code));
    expect(importBoundaryPolicyCatalog.policies.every(({ ruleId }) => registeredRuleIds.has(ruleId))).toBe(true);
    expect(() => validateImportBoundaryCatalog({
      version: 1,
      policies: [
        { id: "duplicate", ruleId: "BOUNDARY-001", description: "One.", from: ["feature-domain"], to: ["feature-ui"] },
        { id: "duplicate", ruleId: "BOUNDARY-002", description: "Two.", from: ["feature-domain"], to: ["feature-ui"] },
      ],
    })).toThrow(/duplicate policy id/);
    expect(() => validateImportBoundaryCatalog({
      version: 1,
      policies: [{ id: "unknown-role", ruleId: "BOUNDARY-001", description: "One.", from: ["unknown"], to: ["feature-ui"] }],
    })).toThrow(/unknown element type/);
    expect(() => validateImportBoundaryCatalog({
      version: 1,
      policies: [{ id: "extra-property", ruleId: "BOUNDARY-001", description: "One.", from: ["feature-domain"], to: ["feature-ui"], note: "extra" }],
    })).toThrow(/unknown property/);
  });

  it("matches owner, profile, public API, and dependency-kind conditions", () => {
    const edge = (fromOwner: string, toOwner: string, profile = true) => evaluateImportBoundaryPolicies({
      from: { type: "feature-domain", owner: fromOwner, publicApi: false },
      to: { type: "app-composition", owner: "repository" },
      profile,
    });
    expect(edge("orders", "repository").map(({ ruleId }) => ruleId)).toContain("BOUNDARY-021");
    expect(edge("orders", "repository", false).map(({ ruleId }) => ruleId)).not.toContain("BOUNDARY-021");
    expect(evaluateImportBoundaryPolicies({
      from: { type: "feature-domain", owner: "orders" },
      to: { type: "feature-infrastructure", owner: "orders" },
      dependencyKind: "export",
    }).map(({ ruleId }) => ruleId)).toContain("BOUNDARY-002");
    expect(evaluateImportBoundaryPolicies({
      from: { type: "feature-domain", owner: "orders" },
      to: { type: "feature-infrastructure", owner: "billing" },
    }).map(({ ruleId }) => ruleId)).toContain("BOUNDARY-008");
    expect(evaluateImportBoundaryPolicies({
      from: { type: "feature-module", owner: "orders", publicApi: true },
      to: { type: "feature-infrastructure", owner: "orders" },
      dependencyKind: "export",
    }).map(({ ruleId }) => ruleId)).toContain("API-001");
    expect(evaluateImportBoundaryPolicies({
      from: { type: "feature-module", owner: "orders", publicApi: false },
      to: { type: "feature-infrastructure", owner: "orders" },
      dependencyKind: "export",
    }).map(({ ruleId }) => ruleId)).not.toContain("API-001");
  });

  it("compiles registry messages and expands public API exports by entrypoint", () => {
    const messages = lintMessageRegistry.architecture;
    const policies = createImportBoundaryPolicies({
      profile: true,
      messages,
      publicEntrypoints: ["index.js", "index.ts"],
    });
    const exports = policies.filter((policy) => policy.dependency?.nodeKind === "export");
    expect(exports.map((policy) => policy.from!.element.fileInternalPath)).toEqual(["index.js", "index.ts"]);
    expect(exports[0].message).toBe(messages.publicInfrastructureExport.message);
    const productionToTests = policies.find((policy) => policy.disallow.to.file?.categories === "test-only");
    expect(productionToTests).toMatchObject({ message: messages.productionToTests.message });
    expect(productionToTests).not.toHaveProperty("from");
    expect(policies.some((policy) => policy.monoatlasRuleId === "BOUNDARY-021")).toBe(true);
  });

  it.each(policyCases)("keeps ESLint aligned with the pure evaluator: $name", async (entry) => {
    const messages = await lintCase(configuredEslint, entry);
    const evaluated = evaluateImportBoundaryPolicies({
      from: { type: entry.fromType, owner: entry.fromOwner, publicApi: entry.fromPublicApi },
      to: { type: entry.toType, owner: entry.toOwner, publicApi: entry.targetPublicApi },
      dependencyKind: entry.dependencyKind as "import" | "export",
      profile: true,
    }).map(({ ruleId }) => ruleId);
    const actual = messages
      .filter(({ ruleId }) => ruleId === "monoatlas-boundaries/dependencies")
      .map(({ messageId }) => messageId)
      .filter(Boolean);
    for (const ruleId of actual) {
      expect(evaluated, `${entry.name} checker policy should be explained by the pure evaluator`).toContain(ruleId);
    }
    expect(actual.length > 0, `${entry.name} should agree on whether the edge violates a structural policy`).toBe(evaluated.length > 0);
  });

  it("creates a reusable evaluator for a validated catalog snapshot", () => {
    const catalog: typeof importBoundaryPolicyCatalog = {
      version: 1,
      policies: [{
        id: "domain-to-application",
        ruleId: "BOUNDARY-001",
        description: "Domain code does not depend on application code.",
        from: ["feature-domain"],
        to: ["feature-application"],
      }],
    };
    const evaluate = createImportBoundaryEvaluator(catalog);
    expect(evaluate({
      from: { type: "feature-domain", owner: "orders" },
      to: { type: "feature-application", owner: "orders" },
    })).toEqual(catalog.policies);
  });

  it("respects profile selection, custom layers, and rule controls in actual lint", async () => {
    const eslint = eslintFor({
      ...baseConfig,
      rules: { "BOUNDARY-002": false, "BOUNDARY-007": { options: { entrypoints: ["index.js"] } } },
    });
    const disabled = await lintCase(eslint, caseFor(
      importBoundaryPolicyCatalog.policies.find(({ ruleId }) => ruleId === "BOUNDARY-002")!,
      "feature-domain",
      "feature-infrastructure",
    ));
    expect(disabled.map(({ message }) => message.match(/^ARCH-\d{3}/)?.[0])).not.toContain("BOUNDARY-002");

    expect(() => eslintFor({ ...baseConfig, architecture: null, rules: {} }))
      .toThrow(/complete feature-layered architecture/);
  });

  it.each([
    { control: false, expected: [] },
    { control: { exceptions: [`${source}/features/orders/business/**`] }, expected: [] },
    { control: { severity: "warning" }, expected: [1] },
  ])("isolates public controls within the shared boundaries executor: $control", async ({ control, expected }) => {
    const eslint = eslintFor({
      ...baseConfig,
      rules: { ...baseConfig.rules, "BOUNDARY-001": control },
    });
    const from = path.join(root, source, paths["feature-domain"]("orders"));
    const code = "import '@/features/orders/usecases/value.js';\n" +
      "import '@/features/orders/adapters/value.js';\n";
    const [result] = await eslint.lintText(code, { filePath: from });
    expect(result.messages.filter(({ message }) => message.startsWith("BOUNDARY-001:"))
      .map(({ severity }) => severity)).toEqual(expected);
    expect(result.messages.filter(({ message }) => message.startsWith("BOUNDARY-002:"))
      .map(({ severity }) => severity)).toEqual([2]);
  });
});
