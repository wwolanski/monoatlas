/*
 * @scenario-id monoatlas-analyzer-config-zustand-eslint-config
 * @targets package:analyzer
 * @scenario scopes granular-selectors to resolved integration files and leaves its unsafe direct rule disabled
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: scopes granular-selectors to resolved integration files and leaves its unsafe direct rule disabled
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { createZustandEslintConfigs, granularSelectorsPlugin } from "#src/features/analysis/infrastructure/eslint/zustand-eslint-config.js";
import { analyzeRepository } from "@monoatlas/analyzer";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-zustand-public-config-"));
afterAll(() => fs.rmSync(projectRoot, { recursive: true, force: true }));

async function publicDiagnostics(subscriptionPolicy: string, rules = {}, { integrationEnabled = true } = {}) {
  const root = path.join(projectRoot, `${subscriptionPolicy}-${integrationEnabled ? "enabled" : "disabled"}`);
  const write = (relative: string, contents: string) => {
    const filename = path.join(root, relative);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);
  };
  write("package.json", JSON.stringify({ name: "zustand-config-fixture", dependencies: { zustand: "^5.0.15" } }));
  write("src/features/orders/application/state/store/store.js", "export const store = {};\n");
  const source = (body: string) => `import { useStore } from "zustand";\nimport { store } from "@/features/orders/application/state/store/store.js";\n${body}\n`;
  write("src/features/orders/ui/components/missing.js", source("export function useValue() { return useStore(store); }"));
  write("src/features/orders/ui/components/unstable.js", source("export function useValue() { return useStore(store, (state) => ({ count: state.count })); }"));
  write("src/features/orders/ui/components/atomic.js", source("export function useAtomic() { const { count } = useStore(store, (state) => state); return count; }"));
  write(".monoatlas/config.yaml", JSON.stringify(explicitFixtureConfig({
    paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
    typescript: { manifest: [], projects: [], lintProject: null },
    tools: { eslint: { enabled: true }, typecheck: { enabled: false }, knip: { enabled: false } },
    architecture: {
      version: 2,
      extensions: { "client-state": integrationEnabled },
      decisions: integrationEnabled ? {
        "state-engine": "zustand", "state-binding": "hooks", "state-access": "actions",
        "state-selectors": "colocated", "state-subscriptions": subscriptionPolicy,
      } : {},
    },
    rules,
  }, { featureNames: ["orders"] })));

  const result = await analyzeRepository({ root, command: "lint", eslintArgs: ["--eslint-only"] });
  expect(result.errors).toEqual([]);
  return result.diagnostics.filter(({ ruleId }) => /^ZUSTAND-/.test(ruleId));
}

describe("Zustand ESLint integration", () => {
  it("scopes granular-selectors to resolved integration files and leaves its unsafe direct rule disabled", () => {
    const configs = createZustandEslintConfigs({ files: ["src/features/orders/**/*.{js,ts,tsx}"] });
    expect(configs).toHaveLength(1);
    expect(configs[0].files).toEqual(["src/features/orders/**/*.{js,ts,tsx}"]);
    expect(configs[0].plugins["granular-selectors"]).toBe(granularSelectorsPlugin);
    expect(configs[0].rules["granular-selectors/granular-selectors"]).toBe("off");
  });

  it("does not load the integration when no architecture scope is active", () => {
    expect(createZustandEslintConfigs({ files: [] })).toEqual([]);
  });

  it("publishes selected and atomic diagnostics through analyzeRepository and honors rule controls", async () => {
    const selected = await publicDiagnostics("selected", {
      "ZUSTAND-001": { severity: "warning" },
      "ZUSTAND-002": { exceptions: ["src/features/orders/ui/components/unstable.js"] },
      "ZUSTAND-003": false,
    });
    expect(selected).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "ZUSTAND-001", severity: "warning", location: expect.objectContaining({ file: "src/features/orders/ui/components/missing.js" }) }),
    ]));
    expect(selected.some(({ ruleId }) => ruleId === "ZUSTAND-002" || ruleId === "ZUSTAND-003")).toBe(false);

    const atomic = await publicDiagnostics("atomic");
    expect(atomic.map(({ ruleId }) => ruleId)).toContain("ZUSTAND-003");
    expect(atomic.map(({ ruleId }) => ruleId)).toContain("ZUSTAND-001");
    expect(atomic.map(({ ruleId }) => ruleId)).toContain("ZUSTAND-002");
  }, 15000); // Two full analyzer/ESLint runs share CPU with the workspace suite.

  it("does not attach Zustand diagnostics when its architecture integration is inactive", async () => {
    expect(await publicDiagnostics("selected", {}, { integrationEnabled: false })).toEqual([]);
  });
});
