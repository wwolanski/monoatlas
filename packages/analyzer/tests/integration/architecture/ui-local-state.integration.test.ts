/*
 * @scenario-id monoatlas-analyzer-architecture-ui-local-state
 * @targets package:analyzer
 * @scenario changes the same hook's STATE-012 activation without changing its boundary
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: changes the same hook's STATE-012 activation without changing its boundary
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

import { engineRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-engine.js";
import { localStateRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-local-state.js";
import { uiModelPurityRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { architectureDecisionCatalog, createReferenceArchitecture, createSeedDesign, createSeedProject, getArchitectureOptions, resolveArchitecturePath, validateArchitectureCatalog } from "#src/public/architecture.js";
import { effectiveSeedConfiguration } from "#tests/support/seed-json.js";

import pilot from "../../fixtures/policy-projection.json" with { type: "json" };
import { eslintRules } from "../../support/eslint-rules.js";

describe("local state decisions and presentation responsibilities", () => {
  it("changes the same hook's STATE-012 activation without changing its boundary", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-policy-pilot-"));
    try {
      const results = [pilot.before, pilot.after].map((decisions) => {
        const architecture = { decisions };
        const reference = createReferenceArchitecture({ architecture, featureName: "orders" });
        const messages = new Linter({ cwd: root }).verify(pilot.code, [{
          files: ["**/*.ts"], languageOptions: { parser: tseslint.parser },
          plugins: { pilot: { rules: eslintRules(localStateRules) } },
          rules: Object.fromEntries(Object.keys(localStateRules).map((id) => [`pilot/${id}`, "error"])),
          settings: { monoatlas: { root, architecture, paths: { source: "src", features: "src/features", packages: null, tests: null } } },
        }], { filename: path.join(root, pilot.filename) });
        return {
          tree: reference.nodes.map(({ path, rules }) => ({ path, rules })),
          rules: reference.nodes.find(({ nodeId }) => nodeId === "feature.ui")!.rules,
          findings: messages.map(({ ruleId }) => ruleId),
        };
      });
      expect(results[0].tree).toEqual(results[1].tree);
      expect(results[0].rules).toContain("STATE-011");
      expect(results[1].rules).toContain("STATE-011");
      expect(results[0].findings).toEqual(pilot.expectedBefore);
      expect(results[1].findings).toEqual(pilot.expectedAfter);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it("publishes both policies independently of optional state extensions, with per-feature overrides", () => {
    const architecture = { features: { orders: { decisions: { "ui-local-state": "components-and-hooks" } } } };
    const orders = createReferenceArchitecture({ architecture, featureName: "orders" });
    const billing = createReferenceArchitecture({ architecture, featureName: "billing" });
    const selected = (reference: typeof orders) => reference.decisionRecord.find(({ id }) => id === "ui-local-state");
    expect(selected(orders)).toMatchObject({ value: "components-and-hooks", scope: "feature", module: "ui", owner: "orders", source: "feature" });
    expect(selected(billing)).toMatchObject({ value: "components", scope: "feature", module: "ui", source: "blueprint" });
    const ui = orders.nodes.find(({ nodeId }) => nodeId === "feature.ui");
    const options = getArchitectureOptions(orders, ui!, { featureName: "orders" }).decisions.find(({ id }) => id === "ui-local-state");
    expect(options!.options.map(({ value, available }) => [value, available])).toEqual([["components", true], ["components-and-hooks", true]]);
    expect(ui!.rules).toContain("STATE-011");
    expect(orders.nodes.find(({ nodeId }) => nodeId === "feature.composition")!.rules).not.toContain("STATE-011");
    expect(orders.policyBindings.find(({ id }) => id === "ui-local-state")!.checks.some(({ kind }) => kind === "review")).toBe(true);
  });

  it("infers presentation model roles from their path without model starter nodes", () => {
    for (const placement of ["directory", "colocated"]) {
      const seededReference = createReferenceArchitecture({
        featureName: "orders", architecture: { layers: { ui: "ui" }, decisions: { "ui-model": placement } },
      });
      const reference = { ...seededReference, nodes: seededReference.nodes.filter(({ contentKind }) => contentKind !== "starter") };
      const files = placement === "directory"
        ? [["model/format.ts", "model"], ["model/order.model.ts", "model"], ["model/order.mapper.ts", "mapper"], ["model/order.formatter.ts", "formatter"]]
        : [["components/view-model.ts", "model"], ["components/order.model.ts", "model"], ["components/order.mapper.ts", "mapper"], ["components/order.formatter.ts", "formatter"]];
      for (const [location, role] of files) {
        expect(resolveArchitecturePath(reference, `src/features/orders/ui/${location}`, "file").node!.uiRole).toBe(role);
      }
      expect(reference.nodes.some(({ uiRole, kind }) => uiRole === "model" && kind === "file")).toBe(false);
    }
  });

  it("rejects invalid UI role metadata in the catalog", () => {
    const catalog = structuredClone(architectureDecisionCatalog);
    Object.assign(catalog.sharedNodes["feature.ui-hooks"], { uiRole: "store" });
    expect(() => validateArchitectureCatalog(catalog)).toThrow(/uiRole/);
    Object.assign(catalog.sharedNodes["feature.ui-hooks"], { uiRole: "hooks" });
    Object.assign(catalog.sharedNodes["feature.ui-hooks"], { role: "application" });
    expect(() => validateArchitectureCatalog(catalog)).toThrow(/uiRole/);
  });
});

const scenarios = [false, "react", "zustand", "custom"].flatMap((stateEngine) =>
  ["components", "components-and-hooks"].flatMap((policy) =>
    ["directory", "colocated"].map((model) => ({ stateEngine, policy, model }))));

describe("generated React UI under local state policy", () => {
  it.each(scenarios)("accepts $stateEngine state, $policy local state and $model model placement", ({ stateEngine, policy, model }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-local-state-seed-"));
    try {
      const design = createSeedDesign({
        applications: { client: { kind: "react-client", root: "client" } }, featureNames: ["orders"],
        architecture: {
          layers: { ui: "ui" },
          extensions: { "ui-state": Boolean(stateEngine), "client-state": true },
          decisions: { "state-engine": "zustand", "state-binding": "hooks", "ui-hooks": "directory", "ui-model": model, "ui-local-state": policy,
            ...(typeof stateEngine === "string" ? { "ui-state-engine": stateEngine } : {}) },
        },
        selection: { starters: true, examples: stateEngine === "react" ? [{ id: "product-filters", owner: "orders" }]
          : stateEngine === "zustand" ? [{ id: "order-draft", owner: "orders" }] : [] },
      });
      const project = createSeedProject(design);
      expect(project.entries.find(({ path }) => path === `client/src/features/orders/ui/${model === "directory" ? "model" : "components"}/view-model.ts`))
        .toMatchObject({ kind: "file", contentKind: "starter", required: false, uiRole: "model" });
      for (const entry of project.entries.filter(({ kind }) => kind === "file")) {
        fs.mkdirSync(path.dirname(path.join(root, entry.path)), { recursive: true });
        fs.writeFileSync(path.join(root, entry.path), entry.content!);
      }
      const config: unknown = effectiveSeedConfiguration(project.entries);
      if (!config || typeof config !== "object") throw new Error("Missing generated configuration.");
      expect(config).toHaveProperty("applications.client.architecture.decisions.ui-local-state", policy);
      const linter = new Linter({ cwd: root });
      const lintConfig: Linter.Config[] = [{
        files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
        plugins: { ui: { rules: eslintRules({ ...localStateRules, ...engineRules, ...uiModelPurityRules }) } },
        rules: Object.fromEntries([...Object.keys(localStateRules), ...Object.keys(engineRules), ...Object.keys(uiModelPurityRules)].map((id) => [`ui/${id}`, "error"])),
        settings: { monoatlas: { ...config, root } },
      }];
      const findings = project.entries.filter(({ kind, path }) => kind === "file" && path.includes("/features/orders/") && /\.tsx?$/.test(path))
        .flatMap((entry) => linter.verify(entry.content!, lintConfig, { filename: path.join(root, entry.path) }).map((finding) => ({ file: entry.path, message: finding.message })));
      expect(findings).toEqual([]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
