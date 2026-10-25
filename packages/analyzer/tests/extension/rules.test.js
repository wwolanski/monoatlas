import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { createConfig } from "../support/create-config.js";
import { defineMessage, defineRepoExtension } from "@repoatlas/analyzer/extension";
import { fixturePath } from "@tests/support/fixture-path.js";

const root = fixturePath("shared", "eslint-project");
const file = "src/features/layers/domain/__eslintArchitectureFixture.jsx";
const source = "const forbidden = 1;\nexport { forbidden };\n";

const noForbiddenIdentifier = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      forbidden: "CUSTOM-001: forbidden identifier",
    },
  },
  create(context) {
    return {
      Identifier(node) {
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
      executors: [
        {
          provider: "repoatlas-custom",
          integration: "custom-eslint-rule",
          rule: "repoatlas-custom/no-forbidden",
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

async function lintWithRules(rules = {}) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: createConfig({
      config: { root, rules },
      extension: extension(),
    }),
  });
  const [result] = await eslint.lintText(source, {
    filePath: path.join(root, file),
  });
  return result.messages;
}

function customMessages(messages) {
  return messages.filter((message) => message.ruleId === "repoatlas-custom/no-forbidden");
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
    await expect(lintWithRules({ "repoatlas-custom/no-forbidden": false }))
      .rejects.toThrow(/repoatlas-custom\/no-forbidden.*CUSTOM-001/);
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
      extendConfig({ config }) {
        sawRuleConfig = config.some(
          (entry) => entry.rules?.["repoatlas-custom/no-forbidden"],
        );
        return config;
      },
    });

    createConfig({ config: { root }, extension: configuredExtension });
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
});
