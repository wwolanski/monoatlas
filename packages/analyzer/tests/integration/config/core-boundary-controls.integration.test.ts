/*
 * @scenario-id monoatlas-analyzer-config-core-boundary-controls
 * @targets package:analyzer
 * @scenario maps every new requirement to its public ID and repair text
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: maps every new requirement to its public ID and repair text
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, describe, expect, it } from "vitest";

import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

import { createFixtureConfig } from "../../support/create-config.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-core-controls-"));
const applicationFile = "src/features/orders/application/use-cases/action.js";
const domainFile = "src/features/orders/domain/value.js";
const otherApplicationFile = "src/features/orders/application/use-cases/other-action.js";
const applicationSource = 'import { createElement } from "react"; import axios from "axios"; export const load = () => fetch("/orders");';
for (const [filename, source] of [[applicationFile, applicationSource], [otherApplicationFile, applicationSource], [domainFile, 'export const load = () => fetch("/orders");']]) {
  fs.mkdirSync(path.dirname(path.join(root, filename)), { recursive: true });
  fs.writeFileSync(path.join(root, filename), source);
}
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const ids = ["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038"];
async function lint(rules = {}, files = [applicationFile, domainFile]) {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createFixtureConfig({ config: {
    root, paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: null },
    typescript: { manifest: [], projects: [], lintProject: null }, architecture: { version: 2 }, rules,
  } }) });
  const results = await eslint.lintFiles(files);
  expect(results.every((result) => result.fatalErrorCount === 0)).toBe(true);
  return lintDiagnostics(results, { kind: "eslint", root, registry: lintMessageRegistry, ruleControls: rules })
    .filter(({ ruleId }) => ids.includes(ruleId));
}

describe("independent core controls in the shipped config", () => {
  it("maps every new requirement to its public ID and repair text", async () => {
    const diagnostics = await lint();
    expect(diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(ids);
    for (const diagnostic of diagnostics) {
      const definition = Object.values(lintMessageRegistry.architecture).find(({ code }) => code === diagnostic.ruleId);
      expect(diagnostic.message).toContain(definition!.fix);
    }
  });
  it.each(ids)("disables %s while retaining the other requirements", async (id) => {
    expect((await lint({ [id]: false })).map(({ ruleId }) => ruleId).sort()).toEqual(ids.filter((candidate) => candidate !== id));
  });
  it.each(ids)("applies warning severity independently for %s", async (id) => {
    const diagnostics = await lint({ [id]: { severity: "warning" } });
    expect(diagnostics).toHaveLength(4);
    expect(diagnostics.find(({ ruleId }) => ruleId === id)!.severity).toBe("warning");
    expect(diagnostics.filter(({ ruleId }) => ruleId !== id).every(({ severity }) => severity === "error")).toBe(true);
  });
  it.each(ids)("excepts the relevant path only for %s", async (id) => {
    const file = id === "BOUNDARY-037" ? domainFile : applicationFile;
    expect((await lint({ [id]: { exceptions: [file] } })).map(({ ruleId }) => ruleId).sort()).toEqual(ids.filter((candidate) => candidate !== id));
  });
  it("retains the same rule in another path and other rules in the excepted path", async () => {
    const diagnostics = await lint({ "BOUNDARY-035": { exceptions: [applicationFile] } }, [applicationFile, otherApplicationFile]);
    expect(diagnostics.filter(({ location }) => location!.file === applicationFile).map(({ ruleId }) => ruleId).sort())
      .toEqual(["BOUNDARY-036", "BOUNDARY-038"]);
    expect(diagnostics.filter(({ location }) => location!.file === otherApplicationFile).map(({ ruleId }) => ruleId).sort())
      .toEqual(["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-038"]);
  });
});
