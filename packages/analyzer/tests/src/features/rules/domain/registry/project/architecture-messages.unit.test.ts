import { describe, expect, it } from "vitest";

import { projectArchitectureMessages, sourceDirectoryMessage } from "#src/features/rules/domain/registry/project/architecture-messages.js";

describe("project architecture messages", () => {
  it("declares complete compiler project inputs for the sole project validation rule", () => {
    expect(projectArchitectureMessages.typeCheck).toMatchObject({ code: "TYPECHECK-001" });
    expect(projectArchitectureMessages.typeCheck.configuration.inputs.map(({ path }) => path)).toEqual([
      "tools.typecheck.enabled", "tools.typecheck.projects", "paths.tsconfig",
    ]);
  });

  it("keeps structural scan scope on the source directory requirement", () => {
    expect(sourceDirectoryMessage).toMatchObject({ code: "STRUCTURE-001" });
    expect(sourceDirectoryMessage.configuration.inputs.map(({ path }) => path)).toEqual(["paths.source"]);
  });
});
