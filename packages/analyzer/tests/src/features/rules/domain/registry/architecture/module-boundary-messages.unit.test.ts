import { describe, expect, it } from "vitest";

import { moduleBoundaryMessages } from "#src/features/rules/domain/registry/architecture/module-boundary-messages.js";

describe("module boundary messages", () => {
  it("attaches the shared architecture scope to each layer dependency requirement", () => {
    expect(moduleBoundaryMessages).toMatchObject({
      domainToApplication: { code: "BOUNDARY-001" },
      domainToInfrastructure: { code: "BOUNDARY-002" },
      domainToUi: { code: "BOUNDARY-003" },
      applicationToInfrastructure: { code: "BOUNDARY-004" },
    });
    for (const definition of Object.values(moduleBoundaryMessages)) {
      expect(definition.configuration.inputs.map(({ path }) => path)).toEqual(expect.arrayContaining([
        "architecture", "paths.source", "paths.features", "paths.packages", "paths.tests", "alias",
      ]));
    }
  });
});
