import { describe, expect, it } from "vitest";

import {
  uiViewFormatterResponsibility,
  uiViewMapperResponsibility,
} from "#src/features/rules/domain/registry/architecture/ui-transform-placement.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("view transformation responsibility registry rules", () => {
  it("publishes two independent warning rules with separate responsibilities", () => {
    const definitions = [uiViewMapperResponsibility, uiViewFormatterResponsibility];
    expect(definitions.map(({ code }) => code)).toEqual(["PLACEMENT-006", "PLACEMENT-007"]);
    expect(new Set(definitions.map(({ code }) => code)).size).toBe(definitions.length);
    expect(definitions.map(({ defaultSeverity }) => defaultSeverity)).toEqual(["warning", "warning"]);
    expect(definitions.map(({ certainty }) => certainty)).toEqual(["heuristic", "heuristic"]);
    expect(uiViewMapperResponsibility.summary).toContain("Keyed transformations");
    expect(uiViewFormatterResponsibility.summary).toContain("Intl formatters");
    expect(uiViewMapperResponsibility.reason).not.toBe(uiViewFormatterResponsibility.reason);
    expect(uiViewMapperResponsibility.fix).toContain("mapper directory");
    expect(uiViewFormatterResponsibility.fix).toContain("formatter directory");
  });

  it("maps keyed mapper facts to its placement effect, source executor and exact inputs", () => {
    expectRegistryRule(uiViewMapperResponsibility, {
      code: "PLACEMENT-006", provider: "monoatlas", certainty: "heuristic", defaultSeverity: "warning",
      executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-view-mapper-responsibility",
        file: "src/features/analysis/infrastructure/eslint/rules/architecture/ui-transform-placement.js" }],
    });
    expect(uiViewMapperResponsibility.parametersSchema).toEqual({
      type: "object", additionalProperties: false,
      properties: { placement: { type: "string", minLength: 1 }, mappers: { type: "string", minLength: 1 }, formatters: { type: "string", minLength: 1 } },
      required: ["placement", "mappers", "formatters"],
    });
    expect(uiViewMapperResponsibility.templateDataSchema).toEqual({
      type: "object", additionalProperties: false,
      properties: { function: { type: "string" }, target: { type: "string" } }, required: ["function", "target"],
    });
    expect(uiViewMapperResponsibility.configuration.architecture).toMatchObject({ status: "declared", effects: ["ui-model-placement"] });
    expect(uiViewMapperResponsibility.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "architecture.features.<feature>.decisions.ui-model", role: "presentation-layout-choice" }),
      expect.objectContaining({ path: "architecture.features.<feature>.decisions.ui-model-mappers", role: "mapper-location-choice" }),
      expect.objectContaining({ path: "recognized local map/find callbacks and JSX call sites", role: "checker-facts" }),
    ]));
  });

  it("maps Intl formatter facts to its placement effect, source executor and exact inputs", () => {
    expectRegistryRule(uiViewFormatterResponsibility, {
      code: "PLACEMENT-007", provider: "monoatlas", certainty: "heuristic", defaultSeverity: "warning",
      executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-view-formatter-responsibility",
        file: "src/features/analysis/infrastructure/eslint/rules/architecture/ui-transform-placement.js" }],
    });
    expect(uiViewFormatterResponsibility.parametersSchema).toEqual(uiViewMapperResponsibility.parametersSchema);
    expect(uiViewFormatterResponsibility.templateDataSchema).toEqual(uiViewMapperResponsibility.templateDataSchema);
    expect(uiViewFormatterResponsibility.configuration.architecture).toMatchObject({ status: "declared", effects: ["ui-model-placement"] });
    expect(uiViewFormatterResponsibility.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "architecture.features.<feature>.decisions.ui-model", role: "presentation-layout-choice" }),
      expect.objectContaining({ path: "architecture.features.<feature>.decisions.ui-model-formatters", role: "formatter-location-choice" }),
      expect.objectContaining({ path: "recognized local Intl formatter calls and JSX call sites", role: "checker-facts" }),
    ]));
  });
});
