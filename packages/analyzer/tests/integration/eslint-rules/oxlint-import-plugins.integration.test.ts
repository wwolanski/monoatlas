/*
 * @scenario-id monoatlas-analyzer-oxlint-import-plugin-bridge
 * @targets package:analyzer
 * @scenario preserves import-x resolution and MonoAtlas boundary diagnostics in Oxlint
 * @flow Run identical import rules through Oxlint's JS bridge and the ESLint fallback → compare diagnostics and execution evidence.
 * @expect Oxlint matches ESLint for unresolved aliases, import ordering, and controlled boundaries.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import boundaries from "eslint-plugin-boundaries";
import { importX } from "eslint-plugin-import-x";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applyRuleControls } from "#src/features/analysis/infrastructure/eslint/eslint-rule-controls.js";
import { createMonoAtlasImportResolver } from "#src/features/analysis/infrastructure/eslint/oxlint-import-resolver.js";
import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

import type { ESLint } from "eslint";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

function write(name: string, contents: string) {
  const filename = path.join(root, name);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

const paths = [
  "src/features/orders/domain/unresolved.js",
  "src/features/orders/domain/order.js",
];
let tsconfig!: string;
let alias!: { "@": string[] };
let resolver!: ReturnType<typeof createMonoAtlasImportResolver>;
let config!: ReturnType<typeof applyRuleControls>;
const boundaryMessage = lintMessageRegistry.architecture.domainToInfrastructureFramework;
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-oxlint-imports-"));
  write("tsconfig.json", JSON.stringify({
    compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] }, allowJs: true },
    include: ["src/**/*.js"],
  }));
  write("package.json", JSON.stringify({ name: "oxlint-import-fixture", private: true }));
  write("src/features/orders/infrastructure/database.js", "export const database = {};\n");
  write("src/features/orders/domain/model.js", "export const model = {};\n");
  write("src/features/orders/domain/valid.js", "export const valid = {};\n");
  tsconfig = path.join(root, "tsconfig.json");
  alias = { "@": [path.join(root, "src")] };
  resolver = createMonoAtlasImportResolver({ project: tsconfig, alias });
  write(paths[0], 'import missing from "@/missing.js"; export default missing;\n');
  write(paths[1], [
    'import { database } from "@/features/orders/infrastructure/database.js";',
    'import { model } from "./model.js";',
    'import fs from "node:fs";',
    'export { database, model, fs };',
  ].join("\n"));
  config = applyRuleControls([{
  files: ["src/**/*.js"],
  languageOptions: { ecmaVersion: "latest", sourceType: "module" },
  settings: {
    monoatlas: { root, oxlintImportResolver: { project: tsconfig, alias } },
    "import-x/resolver-next": [resolver],
    "import/resolver": {
      typescript: { project: tsconfig, extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"] } },
    },
    "boundaries/root-path": root,
    "boundaries/elements": [
      { type: "feature-domain", pattern: "src/features/*/domain", capture: ["feature"], partialMatch: false },
      { type: "feature-infrastructure", pattern: "src/features/*/infrastructure", capture: ["feature"], partialMatch: false },
    ],
    "boundaries/files": [],
  },
  plugins: { "import-x": importX, boundaries: boundaries as ESLint.Plugin },
  rules: {
    "import-x/no-unresolved": "error",
    "import-x/order": ["error", {
      groups: ["builtin", "external", "internal", ["parent", "sibling", "index"], "type"],
      pathGroups: [{ pattern: "@/features/**", group: "internal", position: "after" }],
      pathGroupsExcludedImportTypes: ["builtin"],
      alphabetize: { order: "asc", caseInsensitive: true },
      "newlines-between": "always",
    }],
    "boundaries/dependencies": ["error", {
      default: "allow",
      policies: [{
        from: { element: { type: "feature-domain" } },
        disallow: { to: { element: { type: "feature-infrastructure" } } },
        message: boundaryMessage.message,
        monoatlasRuleId: boundaryMessage.code,
      }],
    }],
  },
}], {}, lintMessageRegistry, root);
});

async function lint(eslintOnly: boolean) {
  const result = await lintOwnerFiles({
    root,
    files: paths,
    config,
    registry: lintMessageRegistry,
    eslintOnly,
  });
  const diagnostics = result.results.flatMap(({ filePath, messages }) => messages.map(({ ruleId, message, line, column }) => ({
    file: path.relative(root, filePath), ruleId, message, line, column,
  })));
  return { diagnostics, execution: result.execution };
}

describe("Oxlint import plugin bridge", () => {
  it("matches ESLint for alias resolution, import order, and controlled boundaries", async () => {
    const oxlint = await lint(false);
    const eslint = await lint(true);
    expect(oxlint.diagnostics).toEqual(eslint.diagnostics);
    expect(oxlint.diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual([
      "import-x/no-unresolved",
      "import-x/order",
      "import-x/order",
      "import-x/order",
      "monoatlas-boundaries/dependencies",
    ]);
    expect(oxlint.diagnostics.every(({ file }) => paths.includes(file))).toBe(true);
    expect(oxlint.execution).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: "completed", executor: expect.objectContaining({ provider: "oxlint" }) }),
    ]));
    const fallbackRules = oxlint.execution.flatMap(({ fallback }) => fallback?.rules ?? []);
    expect(fallbackRules).not.toContain("import-x/no-unresolved");
    expect(fallbackRules).not.toContain("import-x/order");
  });
});
