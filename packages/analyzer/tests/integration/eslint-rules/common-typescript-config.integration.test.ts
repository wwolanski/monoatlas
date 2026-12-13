/*
 * @scenario-id monoatlas-common-typescript-config
 * @targets package:analyzer
 * @scenario Client and package owners share mapped TypeScript diagnostics.
 * @flow Select an explicit owner project → lint independent bad and good sources → verify public rule IDs.
 * @expect Each of the six TypeScript requirements reports its own bad case and accepts its good equivalent.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import { afterEach, describe, expect, it } from "vitest";

import { createCommonTypeScriptConfig } from "#src/features/analysis/infrastructure/eslint/base-eslint-config.js";
import { doubleAssertionRule } from "#src/features/analysis/infrastructure/eslint/double-assertion-config.js";
import { applyRuleControls } from "#src/features/analysis/infrastructure/eslint/eslint-rule-controls.js";
import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const badCases = [
  ["TYPESCRIPT-001", "Promise.resolve(1);"],
  ["TYPESCRIPT-003", "const value = 1 as unknown as string;"],
  ["TYPESCRIPT-004", "if (Promise.resolve(true)) {}"],
  ["TYPESCRIPT-005", "[1].filter(async () => true);"],
  ["TYPESCRIPT-006", "const value = { ...Promise.resolve(1) };"],
  ["TYPESCRIPT-007", "[1].forEach(async () => {});"],
] as const;
const goodSource = [
  "void Promise.resolve(1);",
  "const value: string = 'value';",
  "if (await Promise.resolve(true)) {}",
  "[1].filter(() => true);",
  "const value = { ...{ result: 1 } };",
  "[1].forEach(() => {});",
].join("\n");

describe("common owner TypeScript config", () => {
    it("maps the six independent TypeScript rules for the shared owner config", () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-common-ts-"));
      roots.push(root);
      fs.mkdirSync(path.join(root, "src"), { recursive: true });
      fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
      fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({
        compilerOptions: { strict: true, target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext" },
        include: ["src/**/*.ts"],
      }));
      const types = createCommonTypeScriptConfig({
        files: ["src/**/*.ts"], root, project: path.join(root, "tsconfig.json"), ruleControls: {},
      });
      const config = applyRuleControls([
        ...types.config,
        { files: ["src/**/*.ts"], rules: { "no-restricted-syntax": ["error", ...doubleAssertionRule.slice(1)] as ["error", ...unknown[]] } },
      ], normalizeRuleControls({}), lintMessageRegistry, root);
      const linter = new Linter({ cwd: root });
      const filename = path.join(root, "src/main.ts");
      const lint = (source: string) => {
        fs.writeFileSync(filename, source);
        const messages = linter.verify(source, config, { filename });
        return lintDiagnostics([{ filePath: filename, messages }], {
          kind: "eslint", root, registry: lintMessageRegistry, ruleControls: {},
        });
      };

      for (const [ruleId, source] of badCases) {
        expect(lint(source).map(({ ruleId: id }) => id), ruleId).toContain(ruleId);
      }
      expect(lint(goodSource).map(({ ruleId }) => ruleId).filter((id) => id?.startsWith("TYPESCRIPT-"))).toEqual([]);
    });
});
