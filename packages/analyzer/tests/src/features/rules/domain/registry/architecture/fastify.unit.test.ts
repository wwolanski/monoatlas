import { describe, expect, it } from "vitest";

import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("Fastify independent public obligations", () => {
  const ids = [...Array.from({ length: 8 }, (_, index) => `HTTP-00${index + 1}`), "SERVER-001", "SERVER-002", "TOOLING-010"];
  it.each(ids)("exposes %s independently of its executor", (id) => {
    const result = inspectRule(lintMessageRegistry, id);
    expect(result.rule.kind).toBe("rule");
    expect(result.rule.executors).toContainEqual(expect.objectContaining({ integration: "native", rule: "server-architecture" }));
    expect(result.configuration.inputs).toContainEqual(expect.objectContaining({ path: "applications.<id>.architecture.extensions.http", role: "requirement-activation" }));
  });
  it("keeps body, path, query, success and error as separate fixed obligations", () => {
    expect(new Set(ids.map((id) => inspectRule(lintMessageRegistry, id).rule.summary)).size).toBe(ids.length);
  });
});
