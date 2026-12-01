import { describe, expect, it } from "vitest";

import {
  portApplicationDependencies,
  technicalApplicationDependencies,
  adapterPrivacy,
  adapterPortDeclaration,
} from "#src/domain/rules/registry/architecture/port-adapter-rules.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

const rules = [
  [portApplicationDependencies, "BOUNDARY-040", "port-application-dependencies", "local/port-application-dependencies"],
  [technicalApplicationDependencies, "BOUNDARY-041", "technical-application-dependencies", "local/technical-application-dependencies"],
  [adapterPrivacy, "BOUNDARY-042", "adapter-privacy", "local/adapter-privacy"],
  [adapterPortDeclaration, "API-006", "adapter-port-declaration", "local/adapter-port-declaration"],
];

describe("atomic ports-and-adapters rule registry", () => {
  it.each(rules)("publishes %s as one independently controlled requirement", (definition, code, effect, executorRule) => {
    expectRegistryRule(definition, {
      code,
      provider: "repoatlas",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [expect.objectContaining({
        provider: "repoatlas",
        integration: "custom-eslint-rule",
        rule: executorRule,
      })],
    });
    expect(definition.configuration.architecture.effects).toEqual([effect]);
    expect(definition.fix).not.toMatch(/disable|suppress|ignore/i);
  });
});
