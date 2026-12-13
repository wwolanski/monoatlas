import { describe, expect, it } from "vitest";

import { serverRuntimeRuleIds } from "#src/features/architecture/domain/server-runtime-contract.js";
import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("server runtime rule contracts", () => {
  it.each(serverRuntimeRuleIds)("publishes %s with independently configurable native execution", (id) => {
    const inspection = inspectRule(lintMessageRegistry, id);
    expect(inspection.rule).toMatchObject({ kind: "rule", id,
      executors: [expect.objectContaining({ integration: "native", rule: "server-architecture" })] });
    const field = id.startsWith("SCHEDULE-") ? "schedule" : "workers";
    expect(inspection.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: `applications.<id>.architecture.extensions.${field}`, role: "requirement-activation" }),
    ]));
  });

  it("uses separate purposes for the entry, startup, declared values, and disabled mechanism", () => {
    const requirements = serverRuntimeRuleIds.map((id) => inspectRule(lintMessageRegistry, id).rule);
    for (const field of ["summary", "reason", "fix"] as const) {
      expect(new Set(requirements.map((requirement) => requirement[field])).size).toBe(requirements.length);
    }
  });
});
