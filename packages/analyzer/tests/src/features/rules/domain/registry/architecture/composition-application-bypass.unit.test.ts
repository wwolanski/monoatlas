import { describe, expect, it } from "vitest";

import { compositionApplicationBypass } from "#src/features/rules/domain/registry/architecture/composition-application-bypass.js";
import { getRuleInspection } from "#src/features/rules/domain/registry/rule-guide.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("API-025 compositionApplicationBypass", () => {
  it("keeps its stable identity, static recognition threshold, and executors", () => {
    expectRegistryRule(compositionApplicationBypass, {
      code: "API-025",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        { provider: "monoatlas", integration: "native", rule: "workspace-graph",
          file: "src/features/analysis/infrastructure/checks/workspace-graph.js" },
        { provider: "monoatlas", integration: "native", rule: "server-architecture",
          file: "src/features/analysis/composition/workspace-server-analysis.js" },
      ],
    });
    expect(compositionApplicationBypass.details).toEqual(expect.arrayContaining([
      expect.stringContaining("request-dependent arguments or control flow"),
      expect.stringContaining("at least two distinct direct infrastructure calls"),
    ]));
  });

  it("exposes the owner and recognition limits to inspect-rule", () => {
    expect(getRuleInspection("API-025")).toMatchObject({
      rule: { id: "API-025", reason: expect.stringContaining("Application owns"), fix: expect.stringContaining("Do not add a port or wrapper") },
      configuration: {
        inputs: expect.arrayContaining([
          expect.objectContaining({ path: "architecture.layers.application" }),
          expect.objectContaining({ path: "architecture.layers.composition" }),
          expect.objectContaining({ path: "architecture.layers.infrastructure" }),
        ]),
        architecture: { status: "unmapped", effects: [], reason: expect.stringContaining("resolved owner layers") },
      },
    });
  });
});
