import { describe, expect, it } from "vitest";

import { operationRequirements } from "#src/features/architecture/domain/operation-contracts/requirements.js";
import { inspectRule, validateRuleConfiguration } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { architectureOperations, packageExportCatalog, suppressionJustification, yamlAnchorNames } from "#src/features/rules/domain/registry/operation-contracts.js";

describe("operation contract registry", () => {
  const rules = { ...architectureOperations, "QUALITY-003": suppressionJustification };

  it("pairs each configurable operation with a native evaluator and its selector", () => {
    expect(Object.keys(rules).sort()).toEqual(Object.keys(operationRequirements).sort());
    expect(Object.keys(rules)).toHaveLength(15);
    for (const [id, rule] of Object.entries(rules)) {
      expect(inspectRule(lintMessageRegistry, id).rule.id).toBe(id);
      expect(rule.executors[0]).toMatchObject({ provider: "monoatlas", integration: "native", rule: "operation-contracts" });
      expect(rule.configuration.optionsSchema.properties?.entries.items?.required).toContain(id === "BOUNDARY-064" ? "hostOperations" : "file");
      expect(operationRequirements[id].evaluate).toBeTypeOf("function");
    }
    expect(packageExportCatalog.code).toBe("API-015");
    expect(yamlAnchorNames.code).toBe("TOOLING-013");
  });

  it("requires exactly one BOUNDARY-064 selector", () => {
    const hostOperations = [{ file: "src/host.ts", type: "Host", methods: ["confirm"] }];
    const file = "src/ui/view.tsx";
    const uiOwner = { applicationId: "client", feature: "orders" };
    const validate = (entry: object) => validateRuleConfiguration(lintMessageRegistry, {
      "BOUNDARY-064": { enabled: true, severity: "error", exceptions: [], options: { entries: [entry] } },
    });
    expect(() => validate({ file, hostOperations })).not.toThrow();
    expect(() => validate({ uiOwner, hostOperations })).not.toThrow();
    expect(() => validate({ file, uiOwner, hostOperations })).toThrow("rules.BOUNDARY-064");
    expect(() => validate({ hostOperations })).toThrow("rules.BOUNDARY-064");
    expect(() => validate({ uiOwner: { applicationId: "client" }, hostOperations })).toThrow("rules.BOUNDARY-064");
  });

  it("rejects escaping paths and incomplete declarations", () => {
    for (const file of ["../x.ts", "/x.ts", "src/../x.ts", "src/*.ts", "src/x.css", undefined]) {
      const control = { enabled: true, severity: null, exceptions: [], options: { entries: [{ file, host: "node" }] } };
      expect(() => validateRuleConfiguration(lintMessageRegistry, { "BOUNDARY-067": control })).toThrow("rules.BOUNDARY-067");
    }
  });
});
