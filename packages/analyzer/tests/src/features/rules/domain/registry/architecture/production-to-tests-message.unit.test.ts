import { describe, expect, it } from "vitest";

import { productionToTestsMessage } from "#src/features/rules/domain/registry/architecture/production-to-tests-message.js";

describe("production-to-test message", () => {
  it("combines the declared requirement with native workspace reachability evidence", () => {
    expect(productionToTestsMessage).toMatchObject({
      code: "BOUNDARY-010",
      executors: expect.arrayContaining([expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" })]),
    });
    expect(productionToTestsMessage.configuration.inputs.map(({ path }) => path)).toEqual(expect.arrayContaining([
      "architecture", "workspaceGraph.packageContractFacts.productionRoots[]", "workspaceGraph.packageContractFacts.testOnlyPaths[]",
      "externalPackages.<name>.version", "externalPackages.<name>.entries.<subpath>", "workspaceGraph.edges[]",
    ]));
  });
});
