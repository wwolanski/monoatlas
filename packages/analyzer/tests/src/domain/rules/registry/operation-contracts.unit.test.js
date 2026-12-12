import { describe, expect, it } from "vitest";

import { operationRequirements } from "#src/domain/architecture/operation-contracts/requirements.js";
import { inspectRule, validateRuleConfiguration } from "#src/domain/rules/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { architectureOperations, packageExportCatalog, suppressionJustification, yamlAnchorNames } from "#src/domain/rules/registry/operation-contracts.js";

describe("operation contract registry", () => {
  const rules = { ...architectureOperations, "QUALITY-003": suppressionJustification };

  it("pairs each configurable operation with a native evaluator and an explicit file", () => {
    expect(Object.keys(rules).sort()).toEqual(Object.keys(operationRequirements).sort());
    expect(Object.keys(rules)).toHaveLength(15);
    for (const [id, rule] of Object.entries(rules)) {
      expect(inspectRule(lintMessageRegistry, id).rule.id).toBe(id);
      expect(rule.executors[0]).toMatchObject({ provider: "monoatlas", integration: "native", rule: "operation-contracts" });
      expect(rule.configuration.optionsSchema.properties.entries.items.required).toContain("file");
      expect(operationRequirements[id].evaluate).toBeTypeOf("function");
    }
    expect(packageExportCatalog.code).toBe("API-015");
    expect(yamlAnchorNames.code).toBe("TOOLING-013");
  });

  it("rejects escaping paths and incomplete declarations", () => {
    for (const file of ["../x.ts", "/x.ts", "src/../x.ts", "src/*.ts", "src/x.css", undefined]) {
      const control = { enabled: true, severity: null, exceptions: [], options: { entries: [{ file, host: "node" }] } };
      expect(() => validateRuleConfiguration(lintMessageRegistry, { "BOUNDARY-067": control })).toThrow();
    }
  });
});
