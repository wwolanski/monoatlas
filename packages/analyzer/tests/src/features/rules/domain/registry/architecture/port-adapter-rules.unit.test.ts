import { describe, expect, it } from "vitest";

import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import {
  adapterPortDeclaration,
  adapterPrivacy,
  compositionPortBindings,
  portApplicationDependencies,
  technicalApplicationDependencies,
} from "#src/features/rules/domain/registry/architecture/port-adapter-rules.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

const rules = [
  [portApplicationDependencies, "BOUNDARY-040", "port-application-dependencies", "local/port-application-dependencies"],
  [technicalApplicationDependencies, "BOUNDARY-041", "technical-application-dependencies", "local/technical-application-dependencies"],
  [adapterPrivacy, "BOUNDARY-042", "adapter-privacy", "local/adapter-privacy"],
  [adapterPortDeclaration, "API-006", "adapter-port-declaration", "local/adapter-port-declaration"],
] as const;

describe("atomic ports-and-adapters rule registry", () => {
  it.each(rules)("publishes %s as one independently controlled requirement", (definition, code, effect, executorRule) => {
    expectRegistryRule(definition, {
      code,
      provider: "monoatlas",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [expect.objectContaining({
        provider: "monoatlas",
        integration: "custom-eslint-rule",
        rule: executorRule,
      })],
    });
    expect(definition.configuration.architecture.effects).toEqual([effect]);
    expect(definition.fix).not.toMatch(/disable|suppress|ignore/i);
  });

  it("publishes BOUNDARY-063 with explicit, repository-relative composition entries", () => {
    expectRegistryRule(compositionPortBindings, {
      code: "BOUNDARY-063",
      provider: "monoatlas",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [expect.objectContaining({
        provider: "monoatlas",
        integration: "native",
        rule: "port-adapter-bindings",
      })],
    });
    expect(compositionPortBindings.configuration.architecture.effects).toEqual(["composition-port-bindings"]);
    const schema = compositionPortBindings.configuration.optionsSchema;
    expect(validateDeclarations(schema, { entries: [{ file: "src/features/orders/composition/orders.ts", export: "createOrders" }] })).toEqual([]);
    for (const file of ["/src/features/orders/composition/orders.ts", "../composition/orders.ts", "src/../composition/orders.ts"]) {
      expect(validateDeclarations(schema, { entries: [{ file, export: "createOrders" }] })).not.toEqual([]);
    }
    expect(validateDeclarations(schema, { entries: [
      { file: "src/features/orders/composition/orders.ts", export: "createOrders" },
      { file: "src/features/orders/composition/orders.ts", export: "createOrders" },
    ] })).not.toEqual([]);
  });
});
