import { describe, expect, it } from "vitest";

import { configuredWithInputs, distributionEntry, moduleEntryInputs } from "#src/features/rules/domain/registry/architecture/definition-inputs.js";
import { domainToApplication } from "#src/features/rules/domain/registry/architecture/domain-to-application.js";

describe("architecture definition inputs", () => {
  it("keeps common inputs first and merges later declarations by path", () => {
    const definition = configuredWithInputs(domainToApplication, [
      { path: "paths.source", role: "scope", description: "Updated source root." },
      { path: "custom.scope", role: "scope", description: "A rule-specific scope." },
    ]);
    const inputs = definition.configuration.inputs;

    expect(inputs.map(({ path }) => path)).toEqual([
      "architecture", "paths.source", "paths.features", "paths.packages", "paths.tests", "alias", "custom.scope",
    ]);
    expect(inputs[1]).toMatchObject({ path: "paths.source", description: "Updated source root." });
    expect(moduleEntryInputs.map(({ path }) => path)).toContain("applications.<id>.architecture.entries.public");
    expect(distributionEntry.path).toBe("package.json#exports");
  });
});
