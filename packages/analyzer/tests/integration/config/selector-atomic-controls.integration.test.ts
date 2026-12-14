/*
 * @scenario-id monoatlas-analyzer-config-selector-atomic-controls
 * @targets package:analyzer
 * @scenario reports distinct IDs for runtime imports, external effects and input mutation
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: reports distinct IDs for runtime imports, external effects and input mutation
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, describe, expect, it } from "vitest";

import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

import { createFixtureConfig } from "../../support/create-config.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-selector-controls-"));
const directory = "src/features/orders/ui/state/selectors";
const allFile = `${directory}/all.js`;
const mixedFile = `${directory}/mixed.js`;
const pureFile = `${directory}/pure.js`;
const ids = ["BOUNDARY-031", "PURITY-001", "PURITY-002"];
const sources = {
  [allFile]: 'import { useState } from "react"; export function select(state) { fetch("/orders"); state.count++; return useState; }',
  [mixedFile]: 'export function select(state) { fetch("/orders"); state.count++; return state.count; }',
  [pureFile]: "export function select(state) { return state.count + 1; }",
};
for (const [file, source] of Object.entries(sources)) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
}
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

async function lint({ rules = {}, file = allFile, layout = "directory" } = {}) {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createFixtureConfig({ config: {
    root, alias: "@", paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
    typescript: { manifest: [], projects: [], lintProject: null }, rules,
    architecture: { version: 2, extensions: { "ui-state": true },
      decisions: { "ui-state-engine": "react", "ui-state-selectors": layout } },
  } }) });
  const results = await eslint.lintFiles([file]);
  expect(results.every((result) => result.fatalErrorCount === 0)).toBe(true);
  return { results, diagnostics: lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
    .filter(({ ruleId }) => ids.includes(ruleId)) };
}

describe("atomic selector controls through the shipped ESLint adapter", () => {
  it("reports distinct IDs for runtime imports, external effects and input mutation", async () => {
    const { diagnostics } = await lint();
    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(ids);
    expect(diagnostics.every(({ location }) => location!.file === allFile)).toBe(true);
  });

  it.each(ids)("disables %s independently", async (id) => {
    const { diagnostics } = await lint({ rules: { [id]: false } });
    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(ids.filter((candidate) => candidate !== id));
  });

  it.each(ids)("applies info severity only to %s", async (id) => {
    const { diagnostics } = await lint({ rules: { [id]: { severity: "info" } } });
    expect(diagnostics).toHaveLength(3);
    expect(diagnostics.find(({ ruleId }) => ruleId === id)!.severity).toBe("info");
    expect(diagnostics.filter(({ ruleId }) => ruleId !== id).every(({ severity }) => severity === "error")).toBe(true);
  });

  it.each(ids)("excepts %s independently for the selected file", async (id) => {
    const { diagnostics } = await lint({ rules: { [id]: { exceptions: [allFile] } } });
    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(ids.filter((candidate) => candidate !== id));
  });

  it("keeps mixed effect and mutation findings separate and accepts a pure projection", async () => {
    expect((await lint({ file: mixedFile })).diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["PURITY-001", "PURITY-002"]);
    expect((await lint({ file: pureFile })).diagnostics).toEqual([]);
  });

  it("does not activate separated-selector checks for a colocated policy", async () => {
    expect((await lint({ layout: "colocated" })).diagnostics).toEqual([]);
  });

  it("maps actual executor identity even when human message prefixes claim a different rule", async () => {
    const { results } = await lint();
    const messages = results[0].messages.filter(({ ruleId }) => ruleId?.startsWith("local/selector-"));
    expect(messages).toHaveLength(3);
    const diagnostics = lintDiagnostics([{ ...results[0], messages: [
      ...messages.map((message) => ({ ...message, message: "ARCH-029: PURITY-999: unrelated prose" })),
      { ruleId: "no-unused-vars", message: "PURITY-002: spoofed public identity", severity: 2, line: 1, column: 1 },
    ] }], { kind: "eslint", root, registry: lintMessageRegistry });
    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual([...ids, "no-unused-vars"]);
  });
});
