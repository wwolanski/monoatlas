import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { afterAll, describe, expect, it } from "vitest";
import { createConfig } from "@/config/create-config.js";
import { lintDiagnostics } from "@/analysis/lint-diagnostics.js";
import { lintMessageRegistry } from "@/registry/index.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-state-config-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const sources = {
  "src/features/orders/ui/store/model.js": 'import { useState } from "react"; export const store = { setState: useState };',
  "src/features/orders/ui/selectors/read.js": "export const select = (state) => { state.count++; return state.count; };",
  "src/features/orders/ui/components/view.js": 'import { store } from "@/features/orders/ui/store/model.js"; store.setState({ count: 1 });',
};
for (const [file, source] of Object.entries(sources)) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
}
async function diagnostics(rules = {}) {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createConfig({ config: {
    root, alias: "@", paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
    typescript: { manifest: [], projects: [], lintProject: null }, rules,
    architecture: { version: 2, extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand", "ui-state-selectors": "directory" } },
  } }) });
  const results = await eslint.lintFiles(Object.keys(sources));
  expect(results.every((result) => result.fatalErrorCount === 0)).toBe(true);
  return lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
    .filter((diagnostic) => ["ARCH-028", "ARCH-029", "ARCH-030"].includes(diagnostic.ruleId));
}

describe("state controls through the shipped lint configuration", () => {
  it("runs all three executors and normalizes stable diagnostic IDs", async () => {
    expect((await diagnostics()).map(({ ruleId }) => ruleId).sort()).toEqual(["ARCH-028", "ARCH-029", "ARCH-030"]);
  });
  it("honors severity, disabled rules and scoped exceptions", async () => {
    const result = await diagnostics({
      "ARCH-028": { severity: "warning" }, "ARCH-029": false,
      "ARCH-030": { exceptions: ["src/features/orders/ui/components/**"] },
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ ruleId: "ARCH-028", severity: "warning" });
  });
});
