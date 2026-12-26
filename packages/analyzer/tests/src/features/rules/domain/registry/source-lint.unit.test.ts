import { expect, it } from "vitest";

import { stageExecutorState } from "#src/features/analysis/application/stages.js";
import { isSourceLintExecutor } from "#src/features/architecture/contracts.js";
import { executorProducer, ruleTargets } from "#src/features/rules/domain/registry/executor-routing.js";
import { validateRuleConfiguration } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { sourceLintRule } from "#src/features/rules/domain/registry/source-lint.js";

const definitions = Object.values(lintMessageRegistry).flatMap(category => Object.values(category))
  .filter(definition => definition.executors.some(isSourceLintExecutor));

it("requires a closed option set even for a parameterless source rule", () => {
  const definition = sourceLintRule({ code: "QUALITY-999", rule: "eslint/example",
    summary: "Review this source.", reason: "A defect may be present.", fix: "Check the expression.", limit: "Syntax only." });
  expect(definition.configuration.optionsSchema).toMatchObject({ type: "object", properties: {}, additionalProperties: false });
});

it.each(definitions)("selects only owner lint commands and one native executor for $code", definition => {
  const { code, executors, details } = definition;
  expect(definition).toMatchObject({ kind: "rule", defaultSeverity: "warning", provider: "oxlint" });
  expect(executors).toHaveLength(1);
  expect(ruleTargets(definition)[0].recognition).toEqual(details.join(" "));
  const [executor] = executors;
  for (const testing of [true, false]) {
    expect(executorProducer(code, executor, "react-client", testing)).toBe("clients");
    expect(executorProducer(code, executor, "package", testing)).toBe("tools");
    expect(executorProducer(code, executor, "node-server", testing)).toBe(code.startsWith("REACT") ? undefined : "tools");
    expect(executorProducer(code, executor, "repository", testing)).toBeUndefined();
    const config = { tools: { eslint: { enabled: true } }, testingSystem: testing ? {} : null };
    for (const command of ["lint", "check", "repo", "dead-code", "typecheck"]) {
      for (const eslintArgs of [[], ["--checks-only"], ["--eslint-only"]]) {
        expect(stageExecutorState(executor, { config, command, eslintArgs }).selected)
          .toBe(!eslintArgs.length && ["lint", "check"].includes(command));
      }
    }
  }
});

it.each(definitions.filter(({ configuration }) => configuration.optionsSchema.properties?.max))(
  "accepts the largest supported threshold for $code", ({ code, configuration }) => {
    const defaults = configuration.optionsSchema.default as Record<string, unknown>;
    const options = { ...defaults, max: 4_294_967_295 };
    expect(() => validateRuleConfiguration(lintMessageRegistry, {
      [code]: { enabled: true, severity: "warning", exceptions: [], options },
    })).not.toThrow();
  });

it.each(definitions)("rejects unknown and incomplete options at the public path for $code", definition => {
  const { code, configuration } = definition;
  const validate = (options: unknown) => validateRuleConfiguration(lintMessageRegistry, {
    [code]: { enabled: true, severity: "warning", exceptions: [], options },
  });
  const defaults = configuration.optionsSchema.default as Record<string, unknown>;
  expect(() => validate(defaults)).not.toThrow();
  expect(configuration.examples[0].config).toEqual({ enabled: true, severity: "warning", exceptions: [], options: defaults });
  expect(() => validate({ ...defaults, unknown: true })).toThrow("rules." + code);
  for (const key of Object.keys(defaults)) {
    const incomplete = { ...defaults };
    delete incomplete[key];
    expect(() => validate(incomplete)).toThrow("rules." + code);
    for (const value of key === "max" ? [0, -1, 1.5, "1", 4_294_967_296] : [1, "true"]) {
      expect(() => validate({ ...defaults, [key]: value })).toThrow("rules." + code);
    }
  }
});
