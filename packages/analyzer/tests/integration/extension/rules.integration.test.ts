/*
 * @scenario-id monoatlas-analyzer-extension-rules
 * @targets package:analyzer
 * @scenario registers a custom rule and applies ruleId controls globally and per path
 * @flow Load a declared repository extension → execute its checker against source facts → inspect mapped diagnostics.
 * @expect The analyzer reports the verified result: registers a custom rule and applies ruleId controls globally and per path
 */

import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { fixturePath } from "#tests/support/fixture-path.js";
import { defineMessage, defineRepoExtension } from "@monoatlas/analyzer/extension";

import { createFixtureConfig } from "../../support/create-config.js";

import type { TSESLint, TSESTree } from "@typescript-eslint/utils";

const root = fixturePath("shared", "eslint-project");
const file = "src/features/layers/domain/__eslintArchitectureFixture.jsx";
const source = "const forbidden = 1;\nexport { forbidden };\n";
type LintMessages = Awaited<ReturnType<ESLint["lintText"]>>[number]["messages"];

const noForbiddenIdentifier = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      forbidden: "CUSTOM-001: forbidden identifier",
    },
  },
  create(context: TSESLint.RuleContext<"forbidden", []>) {
    return {
      Identifier(node: TSESTree.Identifier) {
        if (node.name === "forbidden") {
          context.report({ messageId: "forbidden", node });
        }
      },
    };
  },
};

const customRegistry = {
  custom: {
    noForbidden: defineMessage({
      code: "CUSTOM-001",
      summary: "The forbidden identifier must not be used.",
      reason: "The custom check identifies this identifier as unsafe in the project source.",
      fix: "Rename the identifier or remove the code that depends on it.",
      configuration: {
        architecture: { status: "unmapped", effects: [], reason: "This custom identifier policy has no declared architecture effects." },
        inputs: [{ path: "source identifiers", role: "checker-facts", description: "The custom ESLint rule examines identifier names in source files." }],
      },
      executors: [
        {
          provider: "monoatlas-custom",
          integration: "custom-eslint-rule",
          rule: "monoatlas-custom/no-forbidden",
        },
      ],
    }),
  },
};

function extension() {
  return defineRepoExtension({
    registry: customRegistry,
    rules: {
      "no-forbidden": {
        ruleId: "CUSTOM-001",
        rule: noForbiddenIdentifier,
      },
    },
  });
}

async function lintWithRules(rules: Record<string, unknown> = {}) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: createFixtureConfig({
      config: { root, rules },
      extension: extension(),
    }),
  });
  const [result] = await eslint.lintText(source, {
    filePath: path.join(root, file),
  });
  return result.messages;
}

function customMessages(messages: LintMessages) {
  return messages.filter((message) => message.ruleId === "monoatlas-custom/no-forbidden");
}

describe("extension.rules", () => {
  it("registers a custom rule and applies ruleId controls globally and per path", async () => {
    expect(customMessages(await lintWithRules())).not.toHaveLength(0);
    expect(
      customMessages(await lintWithRules({ "CUSTOM-001": false })),
    ).toHaveLength(0);
    expect(
      customMessages(
        await lintWithRules({
          "CUSTOM-001": {
            enabled: true,
            exceptions: ["src/features/layers/domain/**"],
          },
        }),
      ),
    ).toHaveLength(0);
  });

  it("rejects the generated plugin rule name and identifies its public replacement", async () => {
    await expect(lintWithRules({ "monoatlas-custom/no-forbidden": false }))
      .rejects.toThrow(/monoatlas-custom\/no-forbidden.*CUSTOM-001/);
  });

  it("passes extension rule config to extendConfig before final controls", () => {
    let sawRuleConfig = false;
    const configuredExtension = defineRepoExtension({
      registry: customRegistry,
      rules: {
        "no-forbidden": {
          ruleId: "CUSTOM-001",
          rule: noForbiddenIdentifier,
        },
      },
      extendConfig(...args: unknown[]) {
        const input = args[0] as { config: Array<{ rules?: Record<string, unknown> }> };
        sawRuleConfig = input.config.some(
          (entry) => entry.rules?.["monoatlas-custom/no-forbidden"],
        );
        return input.config;
      },
    });

    createFixtureConfig({ config: { root }, extension: configuredExtension });
    expect(sawRuleConfig).toBe(true);
  });

  it("rejects duplicate ruleId values", () => {
    expect(() =>
      defineRepoExtension({
        rules: {
          first: { ruleId: "CUSTOM-001", rule: noForbiddenIdentifier },
          second: { ruleId: "CUSTOM-001", rule: noForbiddenIdentifier },
        },
      }),
    ).toThrow(/duplicate ruleId "CUSTOM-001"/);
  });

  it("requires discoverable defineMessage metadata for every executable", () => {
    expect(() =>
      defineRepoExtension({
        rules: {
          "no-forbidden": {
            ruleId: "CUSTOM-001",
            rule: noForbiddenIdentifier,
          },
        },
      }),
    ).toThrow(/defineMessage.*extension\.registry/);
  });

  it("rejects metadata naming a different ESLint executor", () => {
    expect(() => defineRepoExtension({
      registry: customRegistry,
      rules: { "different-name": { ruleId: "CUSTOM-001", rule: noForbiddenIdentifier } },
    })).toThrow(/CUSTOM-001.*custom-eslint-rule.*monoatlas-custom\/different-name/);
  });

  it("rejects metadata naming a different repository check", () => {
    expect(() => defineRepoExtension({
      registry: customRegistry,
      checks: [{ name: "stale-generated", ruleId: "CUSTOM-001", run: () => false }],
    })).toThrow(/CUSTOM-001.*repository-check.*stale-generated/);
  });

  it("rejects two public requirements claiming the same executable", () => {
    const duplicate = defineMessage({
      ...customRegistry.custom.noForbidden,
      code: "CUSTOM-002",
      summary: "A different requirement.",
    });
    expect(() => defineRepoExtension({
      registry: { custom: { ...customRegistry.custom, duplicate } },
      rules: { "no-forbidden": { ruleId: "CUSTOM-001", rule: noForbiddenIdentifier } },
    })).toThrow(/executor.*CUSTOM-001.*CUSTOM-002/);
  });

  it("accepts a repository check that identifies the registered requirement", () => {
    const definition = defineMessage({
      code: "CUSTOM-003", family: "QUALITY", subject: "source-code",
      summary: "Generated contracts match their source.",
      reason: "Consumers need current generated contracts.",
      fix: "Regenerate contracts from their owning source.",
      configuration: {
        architecture: { status: "unmapped", effects: [], reason: "Generated contract freshness is independent of architecture effects." },
        inputs: [{ path: "generated contracts and owning source", role: "checker-facts", description: "The repository check compares generated contracts with their owning source." }],
      },
      executors: [{ provider: "workspace", integration: "repository-check", rule: "generated-contract" }],
    });
    const configured = defineRepoExtension({
      registry: { custom: { generated: definition } },
      checks: [{ name: "generated-contract", ruleId: "CUSTOM-003", run: () => true }],
    });
    expect(configured.checks[0].ruleId).toBe(definition.code);
  });
});
