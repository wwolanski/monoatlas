import { expect, it } from "vitest";

import { clientStageExecutors } from "#src/features/rules/domain/registry/client-stage-executors.js";
import { getRuleInspection } from "#src/features/rules/domain/registry/rule-guide.js";

it("keeps every native stage connected to distinct public requirements", () => {
  for (const [stage, registrations] of Object.entries(clientStageExecutors)) {
    expect(registrations.length, stage).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (const { ruleId, ...executor } of registrations) {
      expect(executor).toMatchObject({ provider: "monoatlas", integration: "native" });
      expect(getRuleInspection(ruleId).rule.executors, stage).toContainEqual(expect.objectContaining(executor));
      const key = JSON.stringify([ruleId, executor.rule]);
      expect(seen.has(key), stage + " " + key).toBe(false);
      seen.add(key);
    }
  }
});
