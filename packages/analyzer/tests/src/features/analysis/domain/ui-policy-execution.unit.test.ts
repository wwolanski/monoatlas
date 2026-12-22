import { describe, expect, it } from "vitest";

import { attachUiPolicyExecutionRecords } from "#src/features/analysis/domain/ui-policy-execution.js";

const owner = { kind: "application" as const, applicationId: "web", workspaceId: "web" };
const policy = (id: string, ruleId: string, paths: string[], enabled = true, exceptions: string[] = []) => ({
  id, ruleId, repositoryOwner: { kind: "application", applicationId: "web" },
  target: { paths }, controls: { enabled, exceptions },
});
const executorForRule = (ruleId: string) => ({ provider: "oxlint", integration: "native", rule: ruleId });

describe("attachUiPolicyExecutionRecords", () => {
  it("splits observed paths across applications and records independent controls and uncovered paths", () => {
    const records = attachUiPolicyExecutionRecords({
      owner,
      ownerIdentity: { kind: "application", applicationId: "web" },
      root: "/repo",
      files: ["/repo/apps/web/src/a.tsx", "/repo/apps/web/src/b.tsx", "/repo/apps/web/src/c.tsx", "/repo/apps/web/src/d.tsx"],
      policies: [
        policy("style-a", "STYLE-009", ["apps/web/src/a.tsx"]),
        policy("style-b", "STYLE-009", ["apps/web/src/b.tsx"], false),
        policy("signal-cd", "BOUNDARY-074", ["apps/web/src/c.tsx", "apps/web/src/d.tsx"], true, ["apps/web/src/c.tsx"]),
      ],
      executorForRule,
      records: [{
        executor: { provider: "oxlint", integration: "native", rule: "monoatlas-presentation/behavioral-selectors" },
        ruleId: "STYLE-009", status: "completed", owner,
        scope: { kind: "paths", paths: ["apps/web/src/a.tsx", "apps/web/src/b.tsx"], coverage: "observed", description: "Observed." },
      }],
    });

    expect(records).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "STYLE-009", ruleApplicationId: "style-a", status: "completed",
        scope: expect.objectContaining({ paths: ["apps/web/src/a.tsx"] }) }),
      expect.objectContaining({ ruleId: "STYLE-009", ruleApplicationId: "style-b", status: "disabled",
        scope: expect.objectContaining({ paths: ["apps/web/src/b.tsx"] }) }),
      expect.objectContaining({ ruleId: "BOUNDARY-074", ruleApplicationId: "signal-cd", status: "excepted",
        scope: expect.objectContaining({ paths: ["apps/web/src/c.tsx"] }) }),
      expect.objectContaining({ ruleId: "BOUNDARY-074", ruleApplicationId: "signal-cd", status: "unknown",
        scope: expect.objectContaining({ paths: ["apps/web/src/d.tsx"] }) }),
    ]));
    expect(records.flatMap(({ scope }) => scope.paths).filter((file) => file === "apps/web/src/a.tsx")).toHaveLength(1);
    expect(records.flatMap(({ scope }) => scope.paths).filter((file) => file === "apps/web/src/b.tsx")).toHaveLength(1);
  });
});
