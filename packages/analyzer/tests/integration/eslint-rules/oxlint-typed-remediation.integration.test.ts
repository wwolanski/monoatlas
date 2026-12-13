/*
 * @scenario-id monoatlas-analyzer-oxlint-typed-remediation
 * @targets package:analyzer
 * @scenario Preserves typed lint fixes and suggestions after native Oxlint detection.
 * @flow Run both lint paths against the same declared TypeScript project.
 * @expect Oxlint completes on the clean and violating files with the same remediation as ESLint.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { oxlintTypeAwareRule } from "#src/features/analysis/infrastructure/eslint/oxlint-type-aware.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

import { typedConfig, type TypedConfig } from "./oxlint-parser.js";

it("preserves typed lint fixes and suggestions after native Oxlint detection", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-typed-remediation-"));
  try {
    const project = path.join(root, "tsconfig.json");
    const clean = path.join(root, "clean.ts");
    const invalid = path.join(root, "invalid.ts");
    const names = ["no-array-delete", "no-duplicate-type-constituents", "no-unsafe-enum-comparison",
      "require-await", "consistent-type-exports"];
    fs.writeFileSync(project, JSON.stringify({
      compilerOptions: { strict: true, module: "ESNext", target: "ES2022" },
      files: ["clean.ts", "invalid.ts"],
    }));
    fs.writeFileSync(clean, [
      "const numbers = [1]; numbers.splice(0, 1);",
      "export type Unique = string | number;",
      "export async function value(): Promise<string> { return await Promise.resolve('ready'); }",
    ].join("\n"));
    fs.writeFileSync(invalid, [
      "const numbers = [1]; delete numbers[0];",
      "export type Duplicate = string | string;",
      "enum First { Yes = 1 }",
      "enum Second { Yes = 1 }",
      "declare const first: First;",
      "declare const second: Second;",
      "export const comparison = first === second;",
      "export async function value(): Promise<string> { return 'ready'; }",
      "type Input = { field: string };",
      "export { Input };",
    ].join("\n"));
    const config: TypedConfig = {
      files: ["**/*.ts"],
      languageOptions: { parser: typedConfig(project, root).languageOptions.parser, parserOptions: { project, tsconfigRootDir: root } },
      plugins: typedConfig(project, root).plugins,
      rules: Object.fromEntries(names.map((name) => [`@typescript-eslint/${name}`, "error"])),
    };
    for (const name of names) {
      expect(oxlintTypeAwareRule(config, `@typescript-eslint/${name}`, { root, file: invalid }))
        .toMatchObject({ target: `typescript/${name}`, verifyWithEslintOnFinding: true });
    }

    const input = { root, files: [clean, invalid], config: [config], registry: lintMessageRegistry, timeoutMs: 30_000 };
    const [hybrid, eslint] = await Promise.all([
      lintOwnerFiles(input),
      lintOwnerFiles({ ...input, eslintOnly: true }),
    ]);
    const byFile = (results: typeof hybrid.results) => Object.fromEntries(results.map(({ filePath, messages }) => [filePath, messages]));
    const actual = byFile(hybrid.results);
    expect(actual[clean]).toEqual([]);
    expect(actual[invalid]).toHaveLength(names.length);
    expect(actual[invalid].some(({ fix }) => Boolean(fix))).toBe(true);
    expect(actual[invalid].some(({ suggestions }) => suggestions?.length)).toBe(true);
    expect(actual).toEqual(byFile(eslint.results));
    expect(hybrid.execution).toContainEqual(expect.objectContaining({
      executor: { provider: "oxlint", integration: "command", rule: "oxlint" },
      status: "completed", scope: expect.objectContaining({ paths: ["clean.ts", "invalid.ts"] }),
    }));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}, 30_000);
