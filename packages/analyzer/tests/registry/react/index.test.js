import { describe, expect, it } from "vitest";
import { lintMessageRegistry } from "@/registry/index.js";
import { inspectRule } from "@/registry/inspect-rule.js";

describe("React hook rule registry", () => {
  it.each([
    ["REACT-001", "react-hooks/rules-of-hooks"],
    ["REACT-002", "react-hooks/exhaustive-deps"],
  ])("publishes %s with its active plugin executor", (code, executorRule) => {
    const inspection = inspectRule(lintMessageRegistry, code);
    expect(inspection.rule).toMatchObject({ id: code, provider: "eslint-plugin-react-hooks" });
    expect(inspection.rule.executors).toContainEqual(expect.objectContaining({
      provider: "eslint-plugin-react-hooks",
      integration: "eslint-plugin",
      rule: executorRule,
    }));
    expect(inspection.configuration.defaults).toMatchObject({ enabled: true, severity: "error", exceptions: [] });
  });
});
