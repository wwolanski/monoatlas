import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { afterAll, describe, expect, it } from "vitest";
import { createConfig } from "../support/create-config.js";
import { lintDiagnostics } from "@/infrastructure/eslint/lint-diagnostics.js";
import { lintMessageRegistry } from "@/domain/rules/registry/index.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-state-config-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const sources = {
  "src/features/orders/ui/state/store/model.js": 'import { useState } from "react"; export const store = { setState: useState };',
  "src/features/orders/ui/state/selectors/read.js": "export const select = (state) => { state.count++; return state.count; };",
  "src/features/orders/ui/components/view.js": 'import { store } from "@/features/orders/ui/state/store/model.js"; store.setState({ count: 1 });',
  "src/features/orders/ui/components/use-filter.js": "export function useFilter() { return 1; }",
  "src/features/orders/ui/hooks/use-input.js": 'import { useState } from "react"; export function useInput() { return useState(0); }',
  "src/features/orders/ui/model/format.js": 'import { useMemo } from "react"; export const format = useMemo;',
};
for (const [file, source] of Object.entries(sources)) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
}
async function diagnostics(rules = {}) {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createConfig({ config: {
    root, alias: "@", paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
    typescript: { manifest: [], projects: [], lintProject: null }, rules,
    architecture: { version: 2, extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand", "ui-state-selectors": "directory", "ui-hooks": "directory", "ui-model": "directory", "ui-local-state": "components" } },
  } }) });
  const results = await eslint.lintFiles(Object.keys(sources));
  expect(results.every((result) => result.fatalErrorCount === 0)).toBe(true);
  return lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
    .filter((diagnostic) => ["ARCH-028", "PURITY-002", "ARCH-030", "ARCH-031", "ARCH-032", "ARCH-033"].includes(diagnostic.ruleId));
}

describe("state controls through the shipped lint configuration", () => {
  it("runs the state and presentation executors and normalizes stable diagnostic IDs", async () => {
    expect(new Set((await diagnostics()).map(({ ruleId }) => ruleId))).toEqual(new Set(["ARCH-028", "PURITY-002", "ARCH-030", "ARCH-031", "ARCH-032", "ARCH-033"]));
  });
  it("honors severity, disabled rules and scoped exceptions", async () => {
    const result = await diagnostics({
      "ARCH-028": { severity: "warning" }, "PURITY-002": false,
      "ARCH-030": { exceptions: ["src/features/orders/ui/components/**"] },
      "ARCH-031": { severity: "warning" },
      "ARCH-032": { exceptions: ["src/features/orders/ui/hooks/**"] }, "ARCH-033": false,
    });
    expect(result).toHaveLength(2);
    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "ARCH-028", severity: "warning" }),
      expect.objectContaining({ ruleId: "ARCH-031", severity: "warning" }),
    ]));
  });
  it("applies presentation severity independently of shared state controls", async () => {
    const result = await diagnostics({ "ARCH-032": { severity: "warning" }, "ARCH-033": { severity: "warning" } });
    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "ARCH-032", severity: "warning" }),
      expect.objectContaining({ ruleId: "ARCH-033", severity: "warning" }),
    ]));
  });
});
