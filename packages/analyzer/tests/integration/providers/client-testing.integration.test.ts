/*
 * @scenario-id monoatlas-analyzer-providers-client-testing
 * @targets package:analyzer
 * @scenario accepts mirrored client tests, helpers, setup, and the separate E2E tree
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: accepts mirrored client tests, helpers, setup, and the separate E2E tree
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkClientTesting } from "#src/features/analysis/composition/operations/client-testing.js";
import { clientTestingCatalog } from "#src/features/architecture/domain/client-testing.js";

const roots: string[] = [];

type ClientTestingConfig = NonNullable<Parameters<typeof checkClientTesting>[0]>;
type ClientTestingEvidence = { coverage: string; paths: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function touch(root: string, relative: string, contents = "export {};") {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function createRoot({ completeTooling = true }: { completeTooling?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-client-testing-"));
  roots.push(root);
  touch(root, "client/src/app/main.tsx");
  touch(root, "client/src/features/orders/orders.ts");
  touch(root, "client/tests/src/app/main.unit.test.tsx");
  touch(root, "client/tests/src/features/orders/can-cancel.unit.test.tsx");
  touch(root, "client/tests/support/render.tsx");
  touch(root, "client/tests/setup.ts");
  touch(root, "client/tests/e2e/checkout.e2e.test.ts");
  const dependencies = { ...clientTestingCatalog.devDependencies };
  const manifest = { name: "client-fixture", devDependencies: completeTooling ? dependencies : {} };
  touch(root, "package.json", JSON.stringify(manifest, null, 2));
  if (completeTooling) {
    for (const [name, requested] of Object.entries(dependencies)) {
      const directory = path.join(root, "node_modules", ...name.split("/"));
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name, version: requested }));
    }
  }
  touch(root, "vitest.config.js", "export default {};");
  return root;
}

function config(root: string, extra: Partial<ClientTestingConfig> = {}): ClientTestingConfig {
  return {
    root,
    paths: { source: "client/src", features: "client/src/features", tests: "client/tests" },
    testing: { client: {} },
    ...extra,
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("atomic native client testing checks", () => {
  it("accepts mirrored client tests, helpers, setup, and the separate E2E tree", () => {
    const root = createRoot();
    touch(root, "client/src/features/orders/ui/table.tsx");
    touch(root, "client/tests/src/features/orders/ui/sort-order.integration.test.tsx");
    fs.mkdirSync(path.join(root, "client/src/features/empty"), { recursive: true });
    touch(root, "client/tests/src/features/empty/empty-feature.unit.test.ts");
    expect(checkClientTesting(config(root))).toEqual([]);
  });

  it("records only inspected paths and makes no claim that configured tests ran", () => {
    const root = createRoot();
    const evidence: Record<"layout" | "tooling", ClientTestingEvidence | undefined> = { layout: undefined, tooling: undefined };
    checkClientTesting(config(root), { onEvidence: (name, value) => { evidence[name] = value; } });
    expect(evidence.layout).toMatchObject({ coverage: "observed" });
    expect(evidence.tooling).toMatchObject({ coverage: "observed" });
    expect(evidence.tooling?.paths).toContain("package.json");
    expect(evidence.tooling?.paths).toContain("node_modules/vitest/package.json");
  });

  it("reports colocated tests with their exact destination and orphan directories", () => {
    const root = createRoot();
    touch(root, "client/src/features/orders/refund.test.ts");
    touch(root, "client/tests/src/features/unknown/refund.integration.test.ts");

    const diagnostics = checkClientTesting(config(root));
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0]).toMatchObject({
      ruleId: "TEST-005",
      location: { file: "client/src/features/orders/refund.test.ts" },
      evidence: { destination: "client/tests/src/features/orders/refund.test.ts", kind: "colocated-test" },
    });
    expect(diagnostics[1]).toMatchObject({
      ruleId: "TEST-008",
      location: { file: "client/tests/src/features/unknown/refund.integration.test.ts" },
      evidence: { kind: "orphan-test-directory" },
    });
  });

  it("requires the config, setup file, and compatible declared and installed test packages", () => {
    const root = createRoot({ completeTooling: false });
    fs.rmSync(path.join(root, "vitest.config.js"));
    fs.rmSync(path.join(root, "client/tests/setup.ts"));

    const diagnostics = checkClientTesting(config(root));
    expect(diagnostics.filter(({ ruleId }) => ruleId === "TEST-007")).toHaveLength(2);
    const packageNames = (entries: typeof diagnostics, code: string) => entries.filter(({ ruleId }) => ruleId === code)
      .map(({ evidence }) => isRecord(evidence) ? evidence.package : undefined).sort();
    const requiredPackages = Object.keys(clientTestingCatalog.devDependencies).sort();
    const optionalPackage = "@testing-library/user-event";
    const basePackages = requiredPackages.filter((name) => name !== optionalPackage);
    expect(packageNames(diagnostics, "DEPS-008")).toEqual(basePackages);
    expect(packageNames(diagnostics, "DEPS-012")).toEqual(basePackages);
    expect(diagnostics.some(({ location, evidence }) => location?.file === "vitest.config.js" && isRecord(evidence) && evidence.kind === "missing-required-file")).toBe(true);
    expect(diagnostics.some(({ location, evidence }) => location?.file === "client/tests/setup.ts" && isRecord(evidence) && evidence.kind === "missing-required-file")).toBe(true);
    expect(diagnostics.some(({ message }) => message.includes("does not declare vitest"))).toBe(true);

    touch(root, "client/tests/src/features/orders/can-cancel.unit.test.tsx", `import userEvent from "${optionalPackage}";\nexport const user = userEvent.setup();\n`);
    const withUserEvent = checkClientTesting(config(root));
    expect(packageNames(withUserEvent, "DEPS-008")).toEqual(requiredPackages);
    expect(packageNames(withUserEvent, "DEPS-012")).toEqual(requiredPackages);
  });

  it("requires the installed Vitest and coverage provider to use the same exact version", () => {
    const root = createRoot();
    const manifestValue: unknown = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    if (!isRecord(manifestValue) || !isRecord(manifestValue.devDependencies)) throw new Error("Fixture package manifest is invalid.");
    const manifest = { ...manifestValue, devDependencies: { ...manifestValue.devDependencies } };
    manifest.devDependencies.vitest = "5.1.2";
    manifest.devDependencies["@vitest/coverage-v8"] = "5.1.2";
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify(manifest, null, 2));
    fs.writeFileSync(path.join(root, "node_modules/@vitest/coverage-v8/package.json"), JSON.stringify({ name: "@vitest/coverage-v8", version: "5.1.1" }));

    expect(checkClientTesting(config(root)).some(({ ruleId, evidence }) => ruleId === "DEPS-014" && isRecord(evidence) && evidence.kind === "incompatible-installed-pair")).toBe(true);
  });

  it("accepts the supported jsdom major and rejects an unsupported jsdom major", () => {
    const root = createRoot();
    expect(clientTestingCatalog.devDependencies.jsdom).toBe("27.4.0");
    expect(checkClientTesting(config(root))).toEqual([]);

    const manifestValue: unknown = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    if (!isRecord(manifestValue) || !isRecord(manifestValue.devDependencies)) throw new Error("Fixture package manifest is invalid.");
    const manifest = { ...manifestValue, devDependencies: { ...manifestValue.devDependencies, jsdom: "28.0.0" } };
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify(manifest, null, 2));
    fs.writeFileSync(path.join(root, "node_modules/jsdom/package.json"), JSON.stringify({ name: "jsdom", version: "28.0.0" }));

    const diagnostics = checkClientTesting(config(root));
    expect(diagnostics.some(({ ruleId, evidence }) => ruleId === "DEPS-009" && isRecord(evidence) && evidence.package === "jsdom" && evidence.kind === "unsupported-installed-major")).toBe(true);
    expect(diagnostics.some(({ ruleId, evidence }) => ruleId === "DEPS-010" && isRecord(evidence) && evidence.package === "jsdom" && evidence.kind === "unsupported-declaration-range")).toBe(true);
  });

  it("honors disabled controls, severity overrides, exceptions, and disabled coverage tooling", () => {
    const root = createRoot();
    touch(root, "client/src/app/illegal.test.ts");
    expect(checkClientTesting(config(root, { rules: { "TEST-005": false } }))).toEqual([]);
    expect(checkClientTesting(config(root, { rules: { "TEST-005": { severity: "warning" } } })).find(({ ruleId }) => ruleId === "TEST-005")?.severity).toBe("warning");
    expect(checkClientTesting(config(root, { rules: { "TEST-005": { exceptions: ["client/src/app/illegal.test.ts"] } } })).some(({ ruleId }) => ruleId === "TEST-005")).toBe(false);
    const noCoverage = checkClientTesting(config(root, { testing: { client: { coverage: "none" } } }));
    expect(noCoverage.some(({ ruleId, evidence }) => ruleId.startsWith("DEPS-") && isRecord(evidence) && evidence.package === "@vitest/coverage-v8")).toBe(false);
  });

  it("uses custom roots and reports source-root symlinks without traversing them", () => {
    const root = createRoot();
    fs.rmSync(path.join(root, "client/src"), { recursive: true, force: true });
    fs.symlinkSync(path.join(root, "elsewhere"), path.join(root, "client/src"));
    fs.mkdirSync(path.join(root, "elsewhere"), { recursive: true });
    touch(root, "elsewhere/feature.ts");
    const result = checkClientTesting(config(root, {
      paths: { source: "client/src", features: null, tests: "custom/client-tests" },
    }));
    expect(result.some(({ ruleId, location, evidence }) => ruleId === "STRUCTURE-003" && location?.file === "client/src" && isRecord(evidence) && evidence.kind === "symbolic-link")).toBe(true);
  });

  it("requires an explicit paths.tests root when client testing is selected", () => {
    const root = createRoot();
    expect(() => checkClientTesting(config(root, { paths: { ...config(root).paths, tests: null } }))).toThrow(/paths\.tests/);
  });

  it("checks package tests with their own node environment and package-local config", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-testing-"));
    roots.push(root);
    touch(root, "packages/domain/src/index.js");
    touch(root, "packages/domain/tests/src/index.unit.test.js");
    touch(root, "packages/domain/vitest.config.js", "export default {};");
    touch(root, "packages/domain/package.json", JSON.stringify({
      name: "@example/domain",
      devDependencies: { vitest: "5.1.2", "@vitest/coverage-v8": "5.1.2" },
    }));
    for (const name of ["vitest", "@vitest/coverage-v8"]) {
      const directory = path.join(root, "node_modules", ...name.split("/"));
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name, version: "5.1.2" }));
    }

    expect(checkClientTesting({
      root,
      paths: { source: "client/src", features: "client/src/features", tests: "client/tests", packages: "packages" },
      testing: { packages: [{ path: "packages/domain" }] },
    })).toEqual([]);
  });
});
