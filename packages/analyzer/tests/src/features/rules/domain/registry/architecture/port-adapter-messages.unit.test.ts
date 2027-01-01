import { describe, expect, it } from "vitest";

import { portAdapterMessages } from "#src/features/rules/domain/registry/architecture/port-adapter-messages.js";

describe("port and adapter messages", () => {
  it("applies shared architecture inputs consistently across the directional rules", () => {
    expect(portAdapterMessages.portApplicationDependencies.code).toBe("BOUNDARY-040");
    const codes = Object.values(portAdapterMessages).map(({ code }) => code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const definition of Object.values(portAdapterMessages)) {
      expect(definition.configuration.inputs.map(({ path }) => path)).toEqual(expect.arrayContaining([
        "architecture", "paths.source", "paths.features", "paths.packages", "paths.tests", "alias",
      ]));
    }
  });
});
