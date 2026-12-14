/*
 * @scenario-id monoatlas-analyzer-config-rule-controls
 * @targets package:analyzer
 * @scenario normalizes severity aliases and options mappings
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: normalizes severity aliases and options mappings
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import {
  getRuleControl,
  normalizeRuleControls,
} from "#src/features/rules/domain/rule-controls.js";
import { fixturePath } from "#tests/support/fixture-path.js";
import { repositoryConfigurationCatalog } from "@monoatlas/analyzer/architecture";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";
import { createFixtureConfig } from "../../support/create-config.js";


const root = fixturePath("shared", "eslint-project");

async function lintWithRules(filePath: string, source: string, rules = {}) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: createFixtureConfig({
      config: {
        root,
        featureNames: ["canvas"],
        rules,
        paths: {
          features: "src/features",
          packages: null,
          tests: null,
          tsconfig: "tsconfig.json",
        },
        typescript: {
          manifest: ["src/**/*.ts"],
          defaultProjectFiles: [],
        },
      },
    }),
  });
  const [result] = await eslint.lintText(source, {
    filePath: path.join(root, filePath),
  });
  return result.messages;
}

function hasCode(messages: readonly { message: string }[], code: string) {
  return messages.some((message) => message.message.startsWith(`${code}:`));
}

describe("MonoAtlas rule controls", () => {
  it("normalizes severity aliases and options mappings", () => {
    expect(
      normalizeRuleControls({
        CUSTOM: {
          severity: "warn",
          options: { mode: "strict" },
        },
      }),
    ).toEqual({
      CUSTOM: {
        enabled: true,
        exceptions: [],
        severity: "warning",
        options: { mode: "strict" },
      },
    });
  });

  it("returns a complete fresh default control", () => {
    const first = getRuleControl({}, "CUSTOM");
    const second = getRuleControl({}, "CUSTOM");

    expect(first).toEqual({
      enabled: true,
      exceptions: [],
      severity: null,
      options: {},
    });
    expect(first).not.toBe(second);
    expect(first.exceptions).not.toBe(second.exceptions);
    expect(first.options).not.toBe(second.options);
  });

  it("rejects unknown keys and invalid severity/options types", () => {
    expect(() => normalizeRuleControls({ CUSTOM: { unknown: true } })).toThrow(
      'unknown key "unknown"',
    );
    expect(() => normalizeRuleControls({ CUSTOM: { severity: "warnish" } })).toThrow(
      "severity",
    );
    expect(() => normalizeRuleControls({ CUSTOM: { options: [] } })).toThrow(
      "options must be a mapping",
    );
  });

  it("keeps indirect forwarding independent of import controls and direct forwarding", async () => {
    const file = "src/features/layers/domain/__eslintArchitectureFixture.jsx";
    const source = [
      "import * as ui from '@/components/ui/button';",
      "import { Button as LocalButton } from '@/components/ui/button';",
      "export const copy = ui.Button;",
      "const second = LocalButton; export { second };",
      "export { Button } from '@/components/ui/button';",
    ].join("\n");
    const codes = async (rules = {}) => (await lintWithRules(file, source, rules))
      .map(item => item.message.split(":")[0]).filter(code => /^API-0(05|2[234])$/.test(code)).sort();
    expect(await codes()).toEqual(["API-005", "API-022", "API-023", "API-024", "API-024"]);
    expect(await codes({ "API-022": false, "API-023": false })).toEqual(["API-005", "API-024", "API-024"]);
    for (const id of ["API-022", "API-023", "API-024"]) {
      const expected = ["API-005", "API-022", "API-023", "API-024", "API-024"].filter(code => code !== id);
      expect(await codes({ [id]: { exceptions: [file] } })).toEqual(expected);
      expect(await codes({ [id]: false })).toEqual(expected);
    }
  });

  it("disables API-005 globally and for an exception path", async () => {
    const source = "export { Button } from '@/components/ui/button'\n";
    const file = "src/features/layers/domain/__eslintArchitectureFixture.jsx";

    expect(
      hasCode(await lintWithRules(file, source, { "API-005": false }), "API-005"),
    ).toBe(false);
    expect(
      hasCode(
        await lintWithRules(file, source, {
          "API-005": {
            enabled: true,
            exceptions: ["src/features/layers/domain/**"],
          },
        }),
        "API-005",
      ),
    ).toBe(false);
  });

  it("disables BOUNDARY-007 globally and for an exception path", async () => {
    const source = "import '@/features/canvas/domain/canvasFrame'\n";
    const file = "src/features/layers/components/__eslintArchitectureFixture.jsx";

    expect(hasCode(await lintWithRules(file, source), "BOUNDARY-007")).toBe(true);
    expect(
      hasCode(await lintWithRules(file, source, { "BOUNDARY-007": false }), "BOUNDARY-007"),
    ).toBe(false);
    expect(
      hasCode(
        await lintWithRules(file, source, {
          "BOUNDARY-007": {
            enabled: true,
            exceptions: ["src/features/layers/components/**"],
          },
        }),
        "BOUNDARY-007",
      ),
    ).toBe(false);
  });

  it("applies per-policy warning severity to the public entrypoint rule", async () => {
    const messages = await lintWithRules(
      "src/features/layers/components/__eslintArchitectureFixture.jsx",
      "import '@/features/canvas/domain/canvasFrame'\n",
      { "BOUNDARY-007": { severity: "warning" } },
    );
    const diagnostic = messages.find((message) =>
      message.message.startsWith("BOUNDARY-007:"),
    );

    expect(diagnostic?.severity).toBe(1);
    expect(diagnostic?.ruleId).toBe("local/public-entrypoint-only");
  });

  it("disables TYPESCRIPT-003 globally and for an exception path", async () => {
    const source =
      'const input: unknown = "value";\n' +
      "const output = input as unknown as string;\n" +
      "export { output };\n";
    const file = "src/features/canvas/domain/canvasFrame.ts";

    expect(
      hasCode(
        await lintWithRules(file, source, { "TYPESCRIPT-003": false }),
        "TYPESCRIPT-003",
      ),
    ).toBe(false);
    expect(
      hasCode(
        await lintWithRules(file, source, {
          "TYPESCRIPT-003": {
            enabled: true,
            exceptions: ["src/features/canvas/domain/**"],
          },
        }),
        "TYPESCRIPT-003",
      ),
    ).toBe(false);
  });

  it("keeps TYPESCRIPT-003 active in package owners and excludes a single assertion", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-typescript-003-package-"));
    try {
      const config = explicitFixtureConfig({ applications: {}, paths: { packages: "modules" },
        typescript: { manifest: ["modules/alpha/src/**/*.ts"], projects: [], lintProject: null, defaultProjectFiles: [] },
        tools: { typecheck: { enabled: false }, knip: { enabled: false } } });
      config.workspaces.alpha = { root: "modules/alpha", manifest: "modules/alpha/package.json" };
      config.packages.alpha = { workspaceId: "alpha", name: "@fixture/alpha", capabilities: ["node"], policy: {
        enabled: true, layout: "layered", layers: structuredClone((repositoryConfigurationCatalog.packageLayers as Record<"domain" | "application" | "infrastructure" | "composition" | "ui", string>)),
        sourceEntrypoints: [], allowedDependencies: null, enforcePublicImports: true,
      } };
      const file = path.join(root, "modules/alpha/src/unsafe.ts");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const source = 'const input: unknown = "value";\nexport const unsafe = input as unknown as string;\nexport const safe = input as unknown;\n';
      fs.writeFileSync(file, source);
      const eslint = new ESLint({ cwd: root, overrideConfigFile: true,
        overrideConfig: createFixtureConfig({ config, packageId: "alpha", root }) });
      const [result] = await eslint.lintText(source, { filePath: file });

      expect(result.messages.filter(({ message }) => message.startsWith("TYPESCRIPT-003:"))).toHaveLength(1);
      expect(result.messages.find(({ message }) => message.startsWith("TYPESCRIPT-003:"))).toMatchObject({ line: 2 });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("controls IMPORT-002 by public ID, severity, scope, and exceptions", async () => {
    const file = "src/features/layers/domain/__eslintArchitectureFixture.jsx";
    const source = 'import value from "./value.js"; export { value };\n';

    expect(hasCode(await lintWithRules(file, source), "IMPORT-002")).toBe(true);
    expect(
      hasCode(await lintWithRules(file, source, { "IMPORT-002": false }), "IMPORT-002"),
    ).toBe(false);
    expect(
      hasCode(
        await lintWithRules(file, source, {
          "IMPORT-002": { exceptions: ["src/features/layers/domain/**"] },
        }),
        "IMPORT-002",
      ),
    ).toBe(false);

    const warning = await lintWithRules(file, source, {
      "IMPORT-002": { severity: "warning" },
    });
    expect(
      warning.find((message) => message.message.startsWith("IMPORT-002:"))?.severity,
    ).toBe(1);
  });

  it("does not apply IMPORT-002 outside its source scope unless files override it", async () => {
    const source = 'import value from "./value.js"; export { value };\n';

    expect(hasCode(await lintWithRules("vite.config.js", source), "IMPORT-002")).toBe(
      false,
    );
    expect(
      hasCode(
        await lintWithRules("vite.config.js", source, {
          "IMPORT-002": { options: { files: ["vite.config.js"] } },
        }),
        "IMPORT-002",
      ),
    ).toBe(true);
  });

  it("applies IMPORT-002 to TypeScript module extensions without extra setup", async () => {
    const messages = await lintWithRules(
      "src/module.mts",
      'import type { Value } from "./value.mjs"; export type { Value };\n',
    );

    expect(hasCode(messages, "IMPORT-002")).toBe(true);
    expect(messages.some((message) => message.fatal)).toBe(false);
  });

  it("rejects unknown rule identifiers", () => {
    expect(() =>
      createFixtureConfig({ config: { rules: { "UNKNOWN-999": false } } }),
    ).toThrow(/Unknown.*MonoAtlas rule.*"UNKNOWN-999"/);
  });

  it.each([
    ["local/public-entrypoint-only", "BOUNDARY-007"],
    ["boundaries/dependencies", "BOUNDARY-001"],
    ["monoatlas-boundaries/dependencies", "BOUNDARY-001"],
    ["monoatlas-boundaries/dependencies-warning", "BOUNDARY-001"],
    ["internal-import-alias/no-relative-imports", "IMPORT-002"],
  ])("rejects executor %s with its public replacement", (executor, replacement) => {
    expect(() => createFixtureConfig({ config: { rules: { [executor]: false } } }))
      .toThrow(new RegExp(replacement));
  });
});
