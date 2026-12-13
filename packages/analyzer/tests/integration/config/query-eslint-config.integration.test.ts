/*
 * @scenario-id monoatlas-analyzer-config-query-eslint-config
 * @targets package:analyzer
 * @scenario uses the official recommended plugin rules for caller-selected files
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: uses the official recommended plugin rules for caller-selected files
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import queryEslintPlugin from "@tanstack/eslint-plugin-query";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { afterEach, describe, expect, it } from "vitest";

import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import {
  createQueryEslintConfigs,
} from "#src/features/analysis/infrastructure/eslint/query-eslint-config.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

const roots: string[] = [];

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-query-eslint-"));
  roots.push(root);
  return root;
}

async function lint(root: string, filePath: string, source: string, configs: ESLint.Options["overrideConfig"]) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: configs,
  });
  const [result] = await eslint.lintText(source, {
    filePath: path.join(root, filePath),
  });
  return result.messages;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("createQueryEslintConfigs", () => {
  it("uses the official recommended plugin rules for caller-selected files", () => {
    const configs = createQueryEslintConfigs({
      files: ["src/features/*/**/*.{js,jsx,ts,tsx}"],
      typedFiles: [["src/features/*/**/*.{ts,tsx}", "src/**/*.ts"]],
    });

    expect(queryEslintPlugin.meta.name).toBe("@tanstack/eslint-plugin-query");
    expect(configs[0]).toMatchObject({
      name: "monoatlas/tanstack-query/recommended",
      files: ["src/features/*/**/*.{js,jsx,ts,tsx}"],
      rules: {
        "@tanstack/query/exhaustive-deps": "error",
        "@tanstack/query/no-rest-destructuring": "warn",
        "@tanstack/query/stable-query-client": "error",
        "@tanstack/query/no-unstable-deps": "error",
        "@tanstack/query/infinite-query-property-order": "error",
        "@tanstack/query/mutation-property-order": "error",
      },
    });
    expect(configs[0].rules).not.toHaveProperty(
      "@tanstack/query/no-void-query-fn",
    );
    expect(configs[1]).toMatchObject({
      name: "monoatlas/tanstack-query/typescript",
      files: [["src/features/*/**/*.{ts,tsx}", "src/**/*.ts"]],
      rules: { "@tanstack/query/no-void-query-fn": "error" },
    });
  });

  it("accepts an empty feature set and validates glob patterns", () => {
    expect(createQueryEslintConfigs({ files: [], typedFiles: [] })).toEqual([]);
    expect(() => createQueryEslintConfigs({ files: [""] })).toThrow(
      /files\[0\]/,
    );
    expect(() =>
      createQueryEslintConfigs({ files: ["src/**/*.ts"], typedFiles: [[]] }),
    ).toThrow(/typedFiles\[0\]/);
  });

  it("reports unstable clients, incomplete query keys, and unstable hook dependencies", async () => {
    const root = createRoot();
    const file = "src/features/orders/view.jsx";
    const messages = await lint(
      root,
      file,
      [
        'import { QueryClient, useQuery } from "@tanstack/react-query";',
        'import { useEffect } from "react";',
        "function Orders({ user }) {",
        "  const queryClient = new QueryClient();",
        '  const query = useQuery({ queryKey: ["user"], queryFn: async () => user.id });',
        "  useEffect(() => { query.data; }, [query]);",
        "  return query.data;",
        "}",
        "export { Orders };",
      ].join("\n"),
      createQueryEslintConfigs({ files: ["src/**/*.jsx"] }),
    );

    expect(new Set(messages.map(({ ruleId }) => ruleId))).toEqual(
      new Set([
        "@tanstack/query/stable-query-client",
        "@tanstack/query/exhaustive-deps",
        "@tanstack/query/no-unstable-deps",
      ]),
    );

    const diagnostics = lintDiagnostics(
      [{ filePath: path.join(root, file), messages }],
      {
        kind: "eslint",
        root,
        registry: lintMessageRegistry,
        ruleControls: {},
      },
    );
    expect(new Set(diagnostics.map(({ ruleId }) => ruleId))).toEqual(
      new Set(["QUERY-001", "QUERY-003", "QUERY-004"]),
    );
    expect(
      diagnostics.every(
        ({ provider }) => provider.id === "@tanstack/eslint-plugin-query",
      ),
    ).toBe(true);
  });

  it("runs the typed-only void-return rule with TypeScript parser services", async () => {
    const root = createRoot();
    const filePath = path.join(root, "src/features/orders/query.ts");
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(
      path.join(root, "tsconfig.json"),
      JSON.stringify({ include: ["src/**/*.ts"] }),
    );
    fs.writeFileSync(
      path.join(root, "src/react-query.d.ts"),
      'declare module "@tanstack/react-query" { export function useQuery(options: { queryKey: readonly unknown[]; queryFn: () => void }): void; }',
    );
    const source = [
      'import { useQuery } from "@tanstack/react-query";',
      'useQuery({ queryKey: ["orders"], queryFn: (): void => undefined });',
    ].join("\n");
    fs.writeFileSync(filePath, source);

    const messages = await lint(
      root,
      "src/features/orders/query.ts",
      source,
      [
        {
          files: ["src/**/*.ts"],
          languageOptions: {
            parser: tseslint.parser,
            parserOptions: {
              project: "./tsconfig.json",
              tsconfigRootDir: root,
            },
          },
        },
        ...createQueryEslintConfigs({
          files: ["src/**/*.ts"],
          typedFiles: [["src/**/*.ts", "src/features/orders/**/*.ts"]],
        }),
      ],
    );

    expect(messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ruleId: "@tanstack/query/no-void-query-fn",
          message: "queryFn must return a non-undefined value",
        }),
      ]),
    );
  });
});
