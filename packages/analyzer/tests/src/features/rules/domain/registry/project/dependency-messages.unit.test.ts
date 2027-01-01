import { describe, expect, it } from "vitest";

import { dependencyProjectMessages } from "#src/features/rules/domain/registry/project/dependency-messages.js";

describe("project dependency messages", () => {
  it("shares Knip scope across issue-specific checks and adds workspace evidence where needed", () => {
    expect(dependencyProjectMessages.unusedFiles.configuration.inputs.map(({ path }) => path)).toEqual([
      "tools.knip.config", "tools.knip.project", ".monoatlas/knip.json#workspaces", "tools.knip.directory",
    ]);
    expect(dependencyProjectMessages.unlistedDependencies.configuration.inputs.map(({ path }) => path)).toEqual(expect.arrayContaining([
      "tools.knip.config", "workspaceGraph.nodes[].manifest", "workspaceGraph.nodes[].owner", "workspaceGraph.edges[]",
    ]));
  });

  it("includes workspace cycle evidence in the native cycle requirement", () => {
    expect(dependencyProjectMessages.circularDependencies).toMatchObject({ code: "DEPS-005" });
    expect(dependencyProjectMessages.circularDependencies.configuration.inputs.map(({ path }) => path)).toEqual(expect.arrayContaining([
      "tools.knip.config", "workspaceGraph.nodes[].owner", "workspaceGraph.edges[]",
    ]));
  });
});
