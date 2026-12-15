/*
 * @scenario-id monoatlas-analyzer-config-state-atomic-controls
 * @targets package:analyzer
 * @scenario uses each actual store's access policy in one consumer
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: uses each actual store's access policy in one consumer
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
const consumer = "src/features/orders/ui/components/panel.js";
const sources = {
  "src/features/orders/application/state/store/model.js": "export const store = {};",
  "src/features/billing/application/state/store/model.js": "export const store = {};",
  "src/features/orders/ui/hooks/application-state/use-value.js": 'import { useStore } from "zustand"; import { store } from "@/features/orders/application/state/store/model.js"; export const useValue = () => useStore(store, state => state.value);',
  [consumer]: 'import { store as orders } from "@/features/orders/application/state/store/model.js"; import { store as billing } from "@/features/billing/application/state/store/model.js"; orders.setState({ value: 1 }); billing.setState({ value: 2 });',
};
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-atomic-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "monoatlas-state-atomic-fixture", private: true, type: "module" }));
  for (const [file, source] of Object.entries(sources)) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
  }
});

async function lint({ rules = {}, file = consumer, selectors = "directory", ordersAccess = "actions" } = {}) {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createFixtureConfig({ config: {
    root, alias: "@", paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
    typescript: { manifest: [], projects: [], lintProject: null }, rules,
    architecture: { version: 2, extensions: { "client-state": true },
      decisions: { "state-engine": "zustand", "state-binding": "hooks", "state-selectors": selectors },
      features: {
        orders: { decisions: { "state-access": ordersAccess } },
        billing: { decisions: { "state-access": "direct", "state-binding": "direct" } },
      },
    },
  } }) });
  const results = await eslint.lintFiles([file]);
  expect(results.every((result) => result.fatalErrorCount === 0)).toBe(true);
  return lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
    .filter(({ ruleId }) => /^(STATE-|BOUNDARY-0(?:2[6-9]|3[02]))/.test(ruleId));
}

describe("atomic state requirements through the shipped adapter", () => {
  it("uses each actual store's access policy in one consumer", async () => {
    const result = await lint();
    expect(result.map(({ ruleId }) => ruleId).sort()).toEqual(["STATE-007", "STATE-009"]);
    expect(result.find(({ ruleId }) => ruleId === "STATE-009")!.message).toContain("named actions");
  });

  it.each(["STATE-007", "STATE-009"])("disables %s without disabling another requirement", async (id) => {
    expect((await lint({ rules: { [id]: false } })).map(({ ruleId }) => ruleId)).toEqual(
      ["STATE-007", "STATE-009"].filter((other) => other !== id),
    );
  });

  it.each(["STATE-007", "STATE-009"])("scopes exceptions and severity independently for %s", async (id) => {
    const result = await lint({ rules: { [id]: { severity: "info" } } });
    expect(result.find(({ ruleId }) => ruleId === id)!.severity).toBe("info");
    expect(result.find(({ ruleId }) => ruleId !== id)!.severity).toBe("error");
    expect((await lint({ rules: { [id]: { exceptions: [consumer] } } })).map(({ ruleId }) => ruleId)).toEqual(
      ["STATE-007", "STATE-009"].filter((other) => other !== id),
    );
  });

  it("deactivates the raw-write prohibition for the target that permits direct writes", async () => {
    expect((await lint({ ordersAccess: "direct" })).map(({ ruleId }) => ruleId)).toEqual(["STATE-007"]);
  });

  it("requires an owned selector only for the separated managed Zustand binding", async () => {
    const file = "src/features/orders/ui/hooks/application-state/use-value.js";
    expect((await lint({ file })).map(({ ruleId }) => ruleId)).toEqual(["STATE-010"]);
    expect(await lint({ file, selectors: "colocated" })).toEqual([]);
    expect(await lint({ file, rules: { "STATE-010": false } })).toEqual([]);
  });
});
