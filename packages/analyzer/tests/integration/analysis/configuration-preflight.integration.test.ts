/*
 * @scenario-id monoatlas-analyzer-analysis-configuration-preflight
 * @targets package:analyzer
 * @scenario preserves every resolver issue and returns before checks execute
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: preserves every resolver issue and returns before checks execute
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { analyzeRepository } from "@monoatlas/analyzer";
import { materializeRepositoryConfig } from "@monoatlas/analyzer/config";
import { seedWorkspace } from "@monoatlas/analyzer/workspace";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("structured configuration preflight", () => {
  it("preserves every resolver issue and returns before checks execute", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-config-preflight-"));
    roots.push(root);
    const config = materializeRepositoryConfig();
    Reflect.deleteProperty(config.tooling, "alias");
    Reflect.deleteProperty(config.tooling, "ignores");
    fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    const output: string[] = [];

    const result = await analyzeRepository({ root, command: "typecheck", write: (message) => output.push(message) });

    expect(result.errors.map((issue) => ({
      field: "field" in issue && typeof issue.field === "string" ? issue.field : undefined,
      code: issue.code,
    }))).toEqual([
      { field: "tooling.alias", code: "required" },
      { field: "tooling.ignores", code: "required" },
    ]);
    expect(result).toMatchObject({ ok: false, diagnostics: [], execution: { records: [] }, coverage: null, configuration: { status: "invalid" } });
    expect(output).toEqual([]);
  });

  it("rejects a declared extension effect mapping during public analysis preflight", async () => {
    const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-extension-preflight-"));
    roots.push(temporaryRoot);
    const root = path.join(temporaryRoot, "workspace");
    fs.mkdirSync(root);
    seedWorkspace(root, { featureNames: ["orders"] });
    fs.symlinkSync(path.join(process.cwd(), "node_modules"), path.join(root, "node_modules"), "junction");
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), `
import { defineMessage } from "@monoatlas/analyzer/extension";

const definition = defineMessage({
  code: "CUSTOM-997",
  kind: "rule",
  family: "CUSTOM",
  subject: "source-code",
  summary: "The custom requirement must hold.",
  reason: "The extension owns this independent requirement.",
  fix: "Change the source to satisfy the requirement.",
  configuration: {
    architecture: { status: "declared", effects: ["ui-model-input-purity"], reason: "This extension claims a catalog effect." },
    inputs: [{ path: "architecture.decisions.ui-model", role: "activation", description: "Selects model policy." }],
  },
  executors: [{ provider: "monoatlas-custom", integration: "custom-eslint-rule", rule: "monoatlas-custom/custom-rule" }],
});

export default {
  registry: { custom: { customRule: definition } },
  rules: { "custom-rule": { ruleId: "CUSTOM-997", rule: { meta: { type: "problem", schema: [], messages: { violation: "Custom requirement failed." } }, create: () => ({}) } } },
};
`);

    const result = await analyzeRepository({ root });

    expect(result).toMatchObject({ ok: false, diagnostics: [], execution: { records: [] }, coverage: null, configuration: { status: "invalid" } });
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        stage: "workspace-discovery",
        code: "input-error",
        message: expect.stringContaining("Effect ui-model-input-purity does not reference rule CUSTOM-997"),
      }),
    ]));
  });
});
