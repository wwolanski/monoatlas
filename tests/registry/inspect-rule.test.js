import { describe, expect, it } from "vitest";

import {
  formatRuleInspection,
  inspectRule,
  INSPECTION_API_VERSION,
} from "@/registry/inspect-rule.js";
import { lintMessageRegistry } from "@/registry/index.js";

describe("rule inspection API", () => {
  it("returns a versioned full control schema for an option-bearing rule", () => {
    const inspection = inspectRule(lintMessageRegistry, "import-002");
    const objectControl = inspection.configuration.schema.oneOf[1];

    expect(inspection).toMatchObject({
      apiVersion: "repoatlas.rule-inspection/v1",
      rule: {
        id: "IMPORT-002",
        name: "noRelativeInternalImports",
        category: "relativeImports",
      },
      configuration: {
        path: "rules.IMPORT-002",
        defaults: { enabled: true, severity: "error", exceptions: [] },
      },
    });
    expect(INSPECTION_API_VERSION).toBe("repoatlas.rule-inspection/v1");
    expect(objectControl.additionalProperties).toBe(false);
    expect(Object.keys(objectControl.properties)).toEqual([
      "enabled",
      "severity",
      "exceptions",
      "options",
    ]);
    expect(objectControl.properties.options).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: {
        canonicalAlias: { type: "string", "x-defaultFrom": "alias" },
        files: { type: "array", "x-defaultFrom": "paths.source" },
      },
    });
    expect(inspection.configuration.examples).toHaveLength(1);
  });

  it("reports an empty options object for rules without custom options", () => {
    const inspection = inspectRule(lintMessageRegistry, "TYPECHECK-001");
    const options = inspection.configuration.schema.oneOf[1].properties.options;

    expect(options).toMatchObject({
      type: "object",
      default: {},
      properties: {},
      additionalProperties: false,
    });
  });

  it("formats human-readable option defaults and rejects unknown IDs", () => {
    const text = formatRuleInspection(
      inspectRule(lintMessageRegistry, "STRUCTURE-001"),
    );

    expect(text).toContain("STRUCTURE-001 —");
    expect(text).toContain("directory (string; default from: paths.source)");
    expect(text).toContain("--format json");
    expect(() => inspectRule(lintMessageRegistry, "UNKNOWN-999")).toThrow(
      /Unknown RepoAtlas rule ID.*Available IDs/,
    );
    expect(() => inspectRule(lintMessageRegistry, "")).toThrow(/non-empty/);
  });
});
