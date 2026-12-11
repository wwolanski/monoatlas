import { defineMessage, defineRepoExtension } from "@monoatlas/analyzer/extension";

const noLegacyCallDefinition = defineMessage({
  code: "CUSTOM-001",
  kind: "rule",
  family: "BOUNDARY",
  subject: "api-call",
  summary: "Direct calls to the legacyCall identifier are forbidden.",
  reason: "These calls bypass the supported application API.",
  fix: "Replace the direct call with the supported API for that operation.",
  certainty: "deterministic",
  defaultSeverity: "error",
  parametersSchema: { type: "object", properties: {}, additionalProperties: false },
  templateDataSchema: { type: "object", properties: {}, additionalProperties: false },
  configuration: {
    optionsSchema: { type: "object", properties: {}, additionalProperties: false },
    inputs: [{
      path: "CallExpression.callee",
      role: "checker-facts",
      description: "The callee must be an Identifier named legacyCall; aliases and member calls are outside recognition.",
    }],
    architecture: {
      status: "unmapped",
      effects: [],
      reason: "This repository syntax requirement does not consume architecture decisions.",
    },
    examples: [{ description: "Enable direct-call checking", config: {
      enabled: true, severity: null, options: {}, exceptions: [],
    } }],
  },
  executors: [{
    provider: "my-repository",
    integration: "custom-eslint-rule",
    rule: "monoatlas-custom/no-legacy-call",
  }],
});

const noLegacyCall = {
  meta: {
    type: "problem",
    schema: [],
    messages: { violation: noLegacyCallDefinition.message },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "legacyCall") {
          context.report({ node, messageId: "violation" });
        }
      },
    };
  },
};

export default defineRepoExtension({
  name: "my-repository",
  registry: { custom: { noLegacyCall: noLegacyCallDefinition } },
  rules: {
    "no-legacy-call": {
      ruleId: "CUSTOM-001",
      rule: noLegacyCall,
      files: ["client/src/**/*.js"],
      severity: "error",
    },
  },
});
