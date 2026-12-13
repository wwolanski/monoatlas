/*
 * @scenario-id monoatlas-analyzer-portable-domain-boundary
 * @targets package:analyzer
 * @scenario enforces state and workflow dependency boundaries in declared portable domain roots
 * @flow Resolve a portable engine and source role → lint the matching source → verify rule identity.
 * @expect Portable domain boundaries block recognized runtimes while keeping store checks independent.
 */

import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import { createPortableArchitecture, type PortableScope } from "#src/features/architecture/index.js";

import { eslintPlugin } from "../eslint-compat.js";

const root = path.resolve("/tmp/monoatlas-portable-domain-boundary");
const portable = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "custom" });
const scope: PortableScope = {
  name: "orders", root: "packages/sdk/src/features/orders",
  layers: { domain: "packages/sdk/src/features/orders/domain" }, portable, reference: null,
};

function lint(code: string) {
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.ts"],
    languageOptions: { parser: tseslint.parser },
    plugins: { local: eslintPlugin(localArchitectureRules.rules) },
    settings: { monoatlas: { root, portableScopes: [scope] } },
    rules: { "local/portable-domain-state-boundary": "error", "local/portable-domain-store-boundary": "error" },
  }], { filename: path.join(root, "packages/sdk/src/features/orders/domain/order.ts") });
}

describe("portable domain boundary ESLint adapters", () => {
  it("rejects recognized state libraries even when a custom engine is selected", () => {
    const messages = lint('import { createMachine } from "xstate";');
    expect(messages.map(({ ruleId }) => ruleId)).toContain("local/portable-domain-state-boundary");
    expect(messages.map(({ ruleId }) => ruleId)).not.toContain("local/portable-domain-store-boundary");
  });

  it("does not report state libraries outside the declared domain root", () => {
    const messages = new Linter({ cwd: root }).verify('import { createMachine } from "xstate";', [{
      files: ["**/*.ts"], languageOptions: { parser: tseslint.parser }, plugins: { local: eslintPlugin(localArchitectureRules.rules) },
      settings: { monoatlas: { root, portableScopes: [scope] } },
      rules: { "local/portable-domain-state-boundary": "error" },
    }], { filename: path.join(root, "packages/sdk/src/features/orders/application/workflow.ts") });
    expect(messages.filter(({ ruleId }) => ruleId === "local/portable-domain-state-boundary")).toEqual([]);
  });
});
