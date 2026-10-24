import { describe, expect, it } from "vitest";
import reactHooks from "eslint-plugin-react-hooks";
import { lintMessageRegistry } from "@/domain/rules/registry/index.js";
import { inspectRule } from "@/domain/rules/registry/inspect-rule.js";

describe("React hook rule registry", () => {
  const expectations = [
    ["REACT-001", "rulesOfHooks", "rules-of-hooks", "error", "deterministic"],
    ["REACT-002", "exhaustiveDeps", "exhaustive-deps", "error", "deterministic"],
    ["REACT-003", "staticComponents", "static-components", "error", "static-approximation"],
    ["REACT-004", "useMemo", "use-memo", "error", "static-approximation"],
    ["REACT-005", "preserveManualMemoization", "preserve-manual-memoization", "error", "static-approximation"],
    ["REACT-006", "incompatibleLibrary", "incompatible-library", "warning", "static-approximation"],
    ["REACT-007", "immutability", "immutability", "error", "static-approximation"],
    ["REACT-008", "globals", "globals", "error", "static-approximation"],
    ["REACT-009", "refs", "refs", "error", "static-approximation"],
    ["REACT-010", "setStateInEffect", "set-state-in-effect", "error", "static-approximation"],
    ["REACT-011", "errorBoundaries", "error-boundaries", "error", "static-approximation"],
    ["REACT-012", "purity", "purity", "error", "static-approximation"],
    ["REACT-013", "setStateInRender", "set-state-in-render", "error", "static-approximation"],
    ["REACT-014", "unsupportedSyntax", "unsupported-syntax", "warning", "static-approximation"],
    ["REACT-015", "config", "config", "error", "deterministic"],
    ["REACT-016", "gating", "gating", "error", "deterministic"],
  ];

  it.each(expectations)("publishes %s with its active plugin executor and usable guidance", (code, name, executorName, severity, certainty) => {
    const inspection = inspectRule(lintMessageRegistry, code);
    expect(inspection.rule).toMatchObject({
      id: code,
      name,
      provider: "eslint-plugin-react-hooks",
      certainty,
    });
    expect(inspection.rule.summary).toMatch(/\S/);
    expect(inspection.rule.reason).toMatch(/\S/);
    expect(inspection.rule.fix).toMatch(/\S/);
    expect(inspection.rule.executors).toContainEqual(expect.objectContaining({
      provider: "eslint-plugin-react-hooks",
      integration: "eslint-plugin",
      rule: `react-hooks/${executorName}`,
    }));
    expect(inspection.configuration.defaults).toMatchObject({ enabled: true, severity, exceptions: [] });
  });

  it("declares exactly the stable recommended hook executors, with no retired or experimental rules", () => {
    const registered = Object.values(lintMessageRegistry.react).flatMap((definition) =>
      definition.executors
        .filter(({ provider, integration }) => provider === "eslint-plugin-react-hooks" && integration === "eslint-plugin")
        .map(({ rule }) => rule),
    ).sort();
    const recommended = Object.keys(reactHooks.configs.flat.recommended.rules)
      .filter((rule) => rule.startsWith("react-hooks/"))
      .sort();

    expect(registered).toEqual(recommended);
    expect(registered).not.toContain("react-hooks/component-hook-factories");
    expect(registered).not.toContain("react-hooks/void-use-memo");
    expect(registered).not.toContain("react-hooks/memo-dependencies");
    expect(registered).not.toContain("react-hooks/memoized-effect-dependencies");
    expect(registered).not.toContain("react-hooks/exhaustive-effect-dependencies");
    expect(registered).not.toContain("react-hooks/rule-suppression");
  });
});
