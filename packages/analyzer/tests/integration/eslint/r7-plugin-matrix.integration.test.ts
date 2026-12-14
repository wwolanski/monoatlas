/*
 * @scenario-id monoatlas-analyzer-eslint-r7-plugin-matrix
 * @targets package:analyzer
 * @scenario scopes React rules and browser globals to the client source and declared client tests
 * @flow Load the supported ESLint plugin matrix → execute the registered rule fixture → inspect matched rule IDs.
 * @expect The analyzer reports the verified result: scopes React rules and browser globals to the client source and declared client tests
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint, type Rule } from "eslint";
import { afterAll, describe, expect, it } from "vitest";

import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import { createUpstreamRuleAdapter } from "#src/features/analysis/infrastructure/eslint/upstream-rule-adapter.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

import { createFixtureConfig } from "../../support/create-config.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-r7-plugins-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

function write(file: string, source = "export {};\n") {
  const filename = path.join(root, file);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, source);
  return filename;
}

for (const file of [
  "client/src/components/Widget.tsx",
  "client/tests/src/components/Widget.unit.test.tsx",
  "client/tests/e2e/checkout.e2e.test.tsx",
  "services/api/handler.js",
  "packages/domain/src/model.tsx",
  "eslint.config.js",
]) write(file);

async function effectiveConfig(engine: ESLint, filename: string) {
  const config: unknown = await engine.calculateConfigForFile(filename);
  if (!config || typeof config !== "object" || !("rules" in config) || !("languageOptions" in config)) {
    throw new TypeError(`No ESLint configuration for ${filename}.`);
  }
  return config as {
    rules: Record<string, readonly unknown[]>;
    languageOptions: {globals?: Record<string, unknown>};
  };
}

const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: createFixtureConfig({ config: {
    root,
    applications: { client: { kind: "react-client", root: "client", testing: {} } },
    paths: { packages: "packages", tsconfig: null },
    testing: { packages: null },
    typescript: { manifest: [], projects: [], lintProject: null, defaultProjectFiles: [] },
  } }),
});

describe("R7 ESLint plugin activation and diagnostics", () => {
  it("scopes React rules and browser globals to the client source and declared client tests", async () => {
    for (const file of [
      "client/src/components/Widget.tsx",
      "client/tests/src/components/Widget.unit.test.tsx",
      "client/tests/e2e/checkout.e2e.test.tsx",
    ]) {
      const config = await effectiveConfig(eslint, file);
      expect(config.rules["monoatlas-react-hooks/rules-of-hooks"]).toEqual([2]);
      expect(config.rules["react-refresh/only-export-components"]).toEqual([
        2,
        { allowConstantExport: true },
      ]);
      expect(config.languageOptions.globals).toHaveProperty("window");
    }

    for (const file of [
      "services/api/handler.js",
      "packages/domain/src/model.tsx",
      "eslint.config.js",
    ]) {
      const config = await effectiveConfig(eslint, file);
      expect(config.rules["monoatlas-react-hooks/rules-of-hooks"]?.[0] ?? 0).toBe(0);
      expect(config.rules["react-refresh/only-export-components"]?.[0] ?? 0).toBe(0);
      expect(config.languageOptions?.globals?.window).toBeUndefined();
    }
    expect((await effectiveConfig(eslint, "packages/domain/src/model.tsx")).languageOptions.globals)
      .toHaveProperty("process");
    expect((await effectiveConfig(eslint, "eslint.config.js")).languageOptions.globals)
      .toHaveProperty("process");
  });

  it("keeps root Node tooling outside client React and browser scopes when source is the repository root", async () => {
    const rootSourceEslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: createFixtureConfig({ config: {
        root,
        paths: { source: ".", packages: "packages", tsconfig: null },
        testing: { packages: null },
        typescript: { manifest: [], projects: [], lintProject: null, defaultProjectFiles: [] },
      } }),
    });

    for (const file of ["scripts/a.js", "scripts/a.ts", "scripts/a.cjs", ".monoatlas/config.js", ".monoatlas/config.mts", "eslint.config.js", "vite.config.ts", "vitest.config.mts"]) {
      const config = await effectiveConfig(rootSourceEslint, file);
      expect(config.rules["monoatlas-react-hooks/rules-of-hooks"]?.[0] ?? 0).toBe(0);
      expect(config.rules["react-refresh/only-export-components"]?.[0] ?? 0).toBe(0);
      expect(config.languageOptions?.globals?.window).toBeUndefined();
      expect(config.languageOptions.globals).toHaveProperty("process");
    }
  });

  it("omits client plugins and browser globals for package-only projections", async () => {
    const packageEslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: createFixtureConfig({
        clientRuntime: false,
        config: {
          root,
          applications: { client: { kind: "react-client", root: "client", testing: {} } },
          paths: { packages: "packages", tsconfig: null },
          testing: { packages: null },
          typescript: { manifest: [], projects: [], lintProject: null, defaultProjectFiles: [] },
        },
      }),
    });
    const config = await effectiveConfig(packageEslint, "packages/domain/src/model.tsx");
    expect(config.rules["monoatlas-react-hooks/rules-of-hooks"]?.[0] ?? 0).toBe(0);
    expect(config.rules["react-refresh/only-export-components"]?.[0] ?? 0).toBe(0);
    expect(config.languageOptions?.globals?.window).toBeUndefined();
  });

  it("preserves mapped hook output and leaves React and Refresh extras outside the registry", async () => {
    const file = "client/src/components/Widget.tsx";
    const source = [
      'import { useState } from "react";',
      "export function Widget({ enabled }) {",
      "  if (enabled) useState(0);",
      "  return null;",
      "}",
      "export function helper() { return 1; }",
    ].join("\n");
    write(file, source);
    const [result] = await eslint.lintFiles([file]);
    const diagnostics = lintDiagnostics([result], {
      kind: "eslint",
      root,
      registry: lintMessageRegistry,
      ruleControls: {},
    });

    expect(diagnostics.map(({ ruleId }) => ruleId)).toContain("REACT-017");
    expect(diagnostics.map(({ ruleId }) => ruleId)).toContain("react-refresh/only-export-components");
    expect(diagnostics.find(({ ruleId }) => ruleId === "react-refresh/only-export-components"))
      .toMatchObject({
        provider: { id: "eslint-plugin-react-refresh", rule: "react-refresh/only-export-components" },
        severity: "error",
      });

    write(file, [
      "/* eslint-disable react-refresh/only-export-components */",
      source,
    ].join("\n"));
    const [suppressed] = await eslint.lintFiles([file]);
    expect(suppressed.messages.map(({ ruleId }) => ruleId))
      .not.toContain("react-refresh/only-export-components");
  });

  it("fails closed when a registered upstream rule emits an unmapped message ID", async () => {
    const upstream = {
      rules: {
        probe: {
          meta: { schema: [], messages: { known: "known" } },
          create(context: Rule.RuleContext) {
            return { Program(node: Rule.Node) { context.report({ node, messageId: "unknown" }); } };
          },
        },
      },
    };
    const plugin = createUpstreamRuleAdapter({
      plugin: upstream,
      namespace: "probe",
      mappings: { probe: { messageIds: { known: "TEST-001" } } },
    });
    const fixture = write("src/probe.js");
    const probeEslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: [{
        files: ["src/probe.js"],
        plugins: { probe: plugin },
        rules: { "probe/probe": "error" },
      }],
    });

    await expect(probeEslint.lintFiles([fixture]))
      .rejects.toThrow("Unmapped upstream diagnostic probe/unknown");
  });
});
