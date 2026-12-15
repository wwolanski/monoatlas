/*
 * @scenario-id monoatlas-analyzer-config-state-contracts
 * @targets package:analyzer
 * @scenario runs the state and presentation executors and normalizes stable diagnostic IDs
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: runs the state and presentation executors and normalizes stable diagnostic IDs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

import { createFixtureConfig } from "../../support/create-config.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const sources = {
  // The selected Zustand engine rejects React's state-definition API.
  "src/features/orders/ui/state/store/model.js": 'import { useState } from "react"; export const store = { setState: useState };',
  // A selector must not mutate the snapshot it receives.
  "src/features/orders/ui/state/selectors/read.js": "export const select = (state) => { state.count++; return state.count; };",
  // The actions policy forbids raw writes from UI consumers.
  "src/features/orders/ui/components/view.js": 'import { store } from "@/features/orders/ui/state/store/model.js"; store.setState({ count: 1 });',
  // This recognized hook has no state, so it isolates hook placement.
  "src/features/orders/ui/components/use-filter.js": "export function useFilter() { return 1; }",
  // Components only forbids local state in presentation hooks.
  "src/features/orders/ui/hooks/use-input.js": 'import { useState } from "react"; export function useInput() { return useState(0); }',
  // Model code must remain independent of React.
  "src/features/orders/ui/model/format.js": 'import { useMemo } from "react"; export const format = useMemo;',
  // A runtime re-export barrel must not hide its unrelated helper dependency.
  "src/features/orders/ui/components/runtime-dependencies.js": 'export { store } from "../state/store/model.js"; export { format } from "./runtime-helper.js";',
  "src/features/orders/ui/components/runtime-helper.js": "export const format = (value) => value;",
  "src/features/orders/ui/providers/ui-state/provider.js": 'import * as dependencies from "../../components/runtime-dependencies.js"; export const value = dependencies.format(dependencies.store);',
};
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-config-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "monoatlas-state-config-fixture", private: true, type: "module" }));
  for (const [file, source] of Object.entries(sources)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), source);
  }
});
async function diagnostics(rules = {}) {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createFixtureConfig({ config: {
    root, alias: "@", paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
    typescript: { manifest: [], projects: [], lintProject: null }, rules,
    architecture: { version: 2, extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand", "ui-state-selectors": "directory", "ui-hooks": "directory", "ui-model": "directory", "ui-local-state": "components" } },
  } }) });
  const results = await eslint.lintFiles(Object.keys(sources));
  expect(results.every((result) => result.fatalErrorCount === 0)).toBe(true);
  return lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
    .filter((diagnostic) => ["STATE-001", "PURITY-002", "STATE-009", "PLACEMENT-001", "STATE-012", "BOUNDARY-033", "BOUNDARY-029"].includes(diagnostic.ruleId));
}

describe("state controls through the shipped lint configuration", () => {
  it("runs the state and presentation executors and normalizes stable diagnostic IDs", async () => {
    const result = await diagnostics();
    expect(new Set(result.map(({ ruleId }) => ruleId))).toEqual(new Set(["STATE-001", "PURITY-002", "STATE-009", "PLACEMENT-001", "STATE-012", "BOUNDARY-033", "BOUNDARY-029"]));
    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "STATE-001", location: expect.objectContaining({ file: "src/features/orders/ui/state/store/model.js" }) }),
      expect.objectContaining({ ruleId: "PURITY-002", location: expect.objectContaining({ file: "src/features/orders/ui/state/selectors/read.js" }) }),
      expect.objectContaining({ ruleId: "STATE-009", location: expect.objectContaining({ file: "src/features/orders/ui/components/view.js" }) }),
      expect.objectContaining({ ruleId: "PLACEMENT-001", location: expect.objectContaining({ file: "src/features/orders/ui/components/use-filter.js" }) }),
      expect.objectContaining({ ruleId: "STATE-012", location: expect.objectContaining({ file: "src/features/orders/ui/hooks/use-input.js" }) }),
      expect.objectContaining({ ruleId: "BOUNDARY-033", location: expect.objectContaining({ file: "src/features/orders/ui/model/format.js" }) }),
      expect.objectContaining({ ruleId: "BOUNDARY-029", location: expect.objectContaining({ file: "src/features/orders/ui/providers/ui-state/provider.js" }) }),
    ]));
  });
  it("honors severity, disabled rules and scoped exceptions", async () => {
    const result = await diagnostics({
      "STATE-001": { severity: "warning" }, "PURITY-002": false,
      "STATE-009": { exceptions: ["src/features/orders/ui/components/**"] },
      "PLACEMENT-001": { severity: "warning" },
      "STATE-012": { exceptions: ["src/features/orders/ui/hooks/**"] }, "BOUNDARY-033": false,
    });
    expect(result).toHaveLength(3);
    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "STATE-001", severity: "warning" }),
      expect.objectContaining({ ruleId: "PLACEMENT-001", severity: "warning" }),
      expect.objectContaining({ ruleId: "BOUNDARY-029", severity: "error" }),
    ]));
  });
  it("applies presentation severity independently of shared state controls", async () => {
    const result = await diagnostics({ "STATE-012": { severity: "warning" }, "BOUNDARY-033": { severity: "warning" } });
    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "STATE-012", severity: "warning" }),
      expect.objectContaining({ ruleId: "BOUNDARY-033", severity: "warning" }),
    ]));
  });
});
