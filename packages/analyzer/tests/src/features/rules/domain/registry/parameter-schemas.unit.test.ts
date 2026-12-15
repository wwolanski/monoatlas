import { describe, expect, it } from "vitest";

import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { resolveRuleApplications } from "#src/features/rules/composition/rule-applications.js";
import { validateRuleData } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

const definitions = Object.values(lintMessageRegistry).flatMap((category) =>
  Object.values(category),
);

function definitionFor(ruleId: string) {
  const definition = definitions.find(({ code }) => code === ruleId);
  if (!definition) throw new Error(`Missing rule definition ${ruleId}`);
  return definition;
}

function accepts(ruleId: string, value: Record<string, unknown>) {
  expect(validateRuleData(definitionFor(ruleId), value)).toEqual(value);
}

function rejects(ruleId: string, value: Record<string, unknown>) {
  expect(() => validateRuleData(definitionFor(ruleId), value)).toThrow(ruleId);
}

describe("builtin resolved parameter contracts", () => {
  it("requires exact state decision context fields and their string values", () => {
    for (const ruleId of [
      "BOUNDARY-026", "STATE-001", "STATE-002", "STATE-003", "STATE-004", "STATE-005",
      "BOUNDARY-027", "BOUNDARY-028", "BOUNDARY-029", "BOUNDARY-030", "STATE-013",
    ]) accepts(ruleId, { engine: "zustand" });
    for (const ruleId of ["STATE-006", "BOUNDARY-032", "STATE-007", "STATE-008"]) {
      accepts(ruleId, { engine: "zustand", mode: "hooks" });
    }
    accepts("STATE-009", { engine: "zustand", mode: "actions", binding: "hooks" });
    accepts("STATE-010", { engine: "zustand", placement: "directory" });
    accepts("STATE-011", { hooks: "directory", model: "colocated" });
    accepts("STATE-012", { hooks: "directory", model: "colocated", mode: "components" });
    for (const ruleId of ["ZUSTAND-001", "ZUSTAND-002", "ZUSTAND-003"]) {
      accepts(ruleId, { engine: "zustand", strategy: "atomic" });
    }

    rejects("STATE-001", {});
    rejects("STATE-001", { engine: 3 });
    rejects("STATE-006", { engine: "zustand" });
    rejects("STATE-009", { engine: "zustand", mode: "actions", binding: "hooks", extra: true });
    rejects("STATE-010", { engine: "zustand", placement: "" });
  });

  it("accepts only the declared state-selector and model-purity parameter variants", () => {
    accepts("BOUNDARY-031", { placement: "directory", engine: "zustand" });
    accepts("PLACEMENT-001", { placement: "directory", model: "colocated" });
    accepts("PLACEMENT-002", { placement: "directory", mappers: "directory", formatters: "colocated" });
    accepts("BOUNDARY-033", { placement: "directory", mappers: "directory", formatters: "colocated" });
    accepts("BOUNDARY-034", { placement: "directory", mappers: "directory", formatters: "colocated" });
    accepts("PURITY-001", { placement: "directory", engine: "zustand" });
    accepts("PURITY-001", { placement: "directory", mappers: "directory", formatters: "colocated" });
    accepts("PURITY-002", { placement: "directory", engine: "zustand" });
    accepts("PURITY-002", { placement: "directory", mappers: "directory", formatters: "colocated" });
    accepts("STRUCTURE-004", { placement: "directory" });
    accepts("STRUCTURE-004", { placement: "colocated", mappers: "directory", formatters: "colocated" });

    rejects("PURITY-001", { placement: "directory" });
    rejects("PURITY-002", { placement: "directory", engine: "zustand", mappers: "directory" });
    rejects("STRUCTURE-004", { placement: "directory", mappers: "directory" });
    rejects("STRUCTURE-004", { placement: "directory", unexpected: "value" });
    rejects("PLACEMENT-001", { placement: "directory" });
    rejects("BOUNDARY-033", { placement: "directory", mappers: "directory", formatters: "" });
  });

  it("validates option-derived fallback context shapes", () => {
    accepts("BOUNDARY-007", {});
    accepts("BOUNDARY-007", { entrypoints: ["index.ts", "src/index.ts"] });
    accepts("QUALITY-001", { maxLines: 500 });
    accepts("STRUCTURE-001", {});
    accepts("STRUCTURE-001", { directory: "src" });
    accepts("IMPORT-001", {});
    accepts("IMPORT-001", { extensionMap: { ".ts": ".js" }, assetExtensions: "preserve" });
    accepts("IMPORT-002", { relativePolicy: "forbid-all" });
    accepts("IMPORT-002", {
      canonicalAlias: "@",
      files: ["src/**/*.ts"],
      relativePolicy: "allow-within-module",
    });

    rejects("BOUNDARY-007", { entrypoints: "index.ts" });
    rejects("BOUNDARY-007", { entrypoints: [""] });
    rejects("QUALITY-001", { maxLines: "500" });
    rejects("QUALITY-001", { maxLines: 0 });
    rejects("STRUCTURE-001", { directory: "" });
    rejects("IMPORT-001", { extensionMap: { ".ts": "js" } });
    rejects("IMPORT-001", { assetExtensions: "ignore" });
    rejects("IMPORT-002", { canonicalAlias: "@", files: [3], relativePolicy: "forbid-all" });
    rejects("IMPORT-002", { canonicalAlias: "@", files: ["src/**/*.ts"], relativePolicy: "sometimes" });
    rejects("IMPORT-002", { canonicalAlias: "@", files: ["src/**/*.ts"], relativePolicy: "forbid-all", extra: true });
    rejects("IMPORT-002", {});
  });

  it("resolves fallback defaults and explicit option overrides through rule applications", () => {
    const applicationFor = (model: ReturnType<typeof resolveRuleApplications>, ruleId: string) => {
      const application = model.applications.find(({ ruleId: id }) => id === ruleId);
      if (!application) throw new Error(`Missing application ${ruleId}`);
      return application;
    };
    const defaults = resolveRuleApplications();
    expect(applicationFor(defaults, "BOUNDARY-007").parameters).toEqual({});
    expect(applicationFor(defaults, "QUALITY-001").parameters).toEqual({ maxLines: 999 });
    expect(applicationFor(defaults, "STRUCTURE-001").parameters).toEqual({});
    expect(applicationFor(defaults, "IMPORT-001").parameters).toEqual({});
    expect(applicationFor(defaults, "IMPORT-002").parameters).toEqual({ relativePolicy: "forbid-all" });

    const resolved = resolveRuleApplications({
      references: [createReferenceArchitecture({
        featureName: "orders",
        architecture: {
          extensions: { "client-state": true },
          decisions: { "state-selectors": "directory", "ui-model": "directory" },
        },
      })],
      rules: {
        "BOUNDARY-007": { options: { entrypoints: ["src/index.js", "src/secondary.js"] } },
        "QUALITY-001": { options: { maxLines: 500 } },
        "STRUCTURE-001": { options: { directory: "apps/web/src" } },
        "IMPORT-001": { options: { extensionMap: { ".ts": ".js" }, assetExtensions: "preserve" } },
        "IMPORT-002": { options: { canonicalAlias: "@", files: ["apps/web/src/**/*.ts"], relativePolicy: "allow-within-module" } },
      },
    });
    expect(applicationFor(resolved, "BOUNDARY-007").parameters).toEqual({ entrypoints: ["src/index.js", "src/secondary.js"] });
    expect(applicationFor(resolved, "QUALITY-001").parameters).toEqual({ maxLines: 500 });
    expect(applicationFor(resolved, "STRUCTURE-001").parameters).toEqual({ directory: "apps/web/src" });
    expect(applicationFor(resolved, "IMPORT-001").parameters).toEqual({ extensionMap: { ".ts": ".js" }, assetExtensions: "preserve" });
    expect(applicationFor(resolved, "IMPORT-002").parameters).toEqual({ canonicalAlias: "@", files: ["apps/web/src/**/*.ts"], relativePolicy: "allow-within-module" });

    const modelPurity = resolved.applications.find(({ ruleId, target }) => ruleId === "PURITY-002" && target.id === "ui-model-input-purity");
    if (!modelPurity) throw new Error("Missing model purity application");
    expect(modelPurity.applicability).toBe("applicable");
    expect(validateRuleData(definitionFor("PURITY-002"), modelPurity.parameters)).toEqual(modelPurity.parameters);
  });

  it("closes rules that do not consume resolved parameters", () => {
    accepts("STRUCTURE-003", {});
    accepts("STRUCTURE-005", {});
    accepts("STRUCTURE-006", {});
    accepts("STRUCTURE-007", {});
    accepts("PLACEMENT-003", {});
    rejects("STRUCTURE-003", { anything: "else" });
  });
});
