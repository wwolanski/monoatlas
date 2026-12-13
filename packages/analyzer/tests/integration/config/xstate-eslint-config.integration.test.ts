/*
 * @scenario-id monoatlas-analyzer-config-xstate-eslint-config
 * @targets package:analyzer
 * @scenario maps diagnostics to public IDs and honors severity and file exceptions
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: maps diagnostics to public IDs and honors severity and file exceptions
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, describe, expect, it } from "vitest";

import { createXstateEslintConfigs } from "#src/features/analysis/infrastructure/eslint/xstate-eslint-config.js";
import { analyzeRepository } from "@monoatlas/analyzer";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";


const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-xstate-public-config-"));
afterAll(() => fs.rmSync(projectRoot, { recursive: true, force: true }));

async function diagnostics(enabled: boolean, rules = {}, source: string | null = null) {
  const root = path.join(projectRoot, enabled ? "active" : "inactive");
  const write = (relative: string, contents: string) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  write("package.json", JSON.stringify({ name: "workflow-fixture", dependencies: { xstate: "^5.33.3" } }));
  const code = source ?? 'import { createMachine } from "xstate"; export const workflow = createMachine({ states: { idle: {} } });';
  write("src/features/orders/application/state/workflows/broken.js", code);
  write("src/features/orders/application/state/workflows/excepted.js", code);
  write("src/features/plain/application/broken.js", code);
  write(".monoatlas/config.yaml", JSON.stringify(explicitFixtureConfig({
    paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
    typescript: { manifest: [], projects: [], lintProject: null },
    tools: { eslint: { enabled: true }, typecheck: { enabled: false }, knip: { enabled: false } },
    architecture: { version: 2, features: { orders: { extensions: { "workflow-state": enabled }, decisions: enabled ? { "workflow-engine": "xstate" } : {} } } },
    rules,
  }, { featureNames: ["orders", "plain"] })));
  const result = await analyzeRepository({ root, command: "lint", eslintArgs: ["--eslint-only"] });
  expect(result.errors).toEqual([]);
  return result.diagnostics.filter(({ ruleId }) => ruleId.startsWith("XSTATE-"));
}

async function mappedDiagnostics(source: string, ruleControls = {}) {
  const eslint = new ESLint({
    cwd: process.cwd(),
    overrideConfigFile: true,
    overrideConfig: createXstateEslintConfigs({
      files: ["**/*.js"],
      ruleControls,
      root: process.cwd(),
    }) as ESLint.Options["overrideConfig"],
  });
  const [result] = await eslint.lintText(source, { filePath: `${process.cwd()}/xstate-fixture.js` });
  return result.messages;
}

describe("XState public configuration", () => {
  it("maps diagnostics to public IDs and honors severity and file exceptions", async () => {
    const result = await diagnostics(true, { "XSTATE-001": { severity: "warning", exceptions: ["src/features/orders/application/state/workflows/excepted.js"] } });
    expect(result).toEqual([expect.objectContaining({
      ruleId: "XSTATE-001", severity: "warning",
      location: expect.objectContaining({ file: "src/features/orders/application/state/workflows/broken.js" }),
    })]);
  });

  it("keeps inactive integration scopes free of XState diagnostics", async () => {
    expect(await diagnostics(false)).toEqual([]);
  });

  it("routes final-state and onDone findings to separate public controls", async () => {
    const source = 'import { createMachine } from "xstate"; createMachine({ states: { done: { type: "final", on: { RETRY: "done" }, onDone: "done" } } });';
    const result = await mappedDiagnostics(source, { "XSTATE-009": { enabled: false } });
    expect(result.filter(({ ruleId }) => ruleId === "monoatlas-xstate/valid-state-config").map(({ messageId }) => messageId)).toEqual(["XSTATE-010::onDone"]);
  });

  it("routes removed XState options by their structured field before formatting", async () => {
    const source = 'import { createMachine } from "xstate"; createMachine({ preserveActionOrder: true, states: { idle: { on: { GO: { cond: "ready", internal: false } }, invoke: { src: "job", autoForward: true } } } });';
    const result = await mappedDiagnostics(source, { "XSTATE-011": { enabled: false } });
    expect(result.filter(({ ruleId }) => ruleId === "monoatlas-xstate/v5-config").map(({ messageId }) => messageId).sort()).toEqual([
      "XSTATE-012::obsolete.cond",
      "XSTATE-013::obsolete.internal",
      "XSTATE-015::obsolete.autoForward",
    ]);
  });
});
