import { describe, expect, it } from "vitest";

import { createPortableArchitecture, getPortableArchitectureOptions } from "#src/public/architecture.js";

describe("portable architecture authoring options", () => {
  it("reports layout and source-root requirements with a repair reason", () => {
    const options = getPortableArchitectureOptions(createPortableArchitecture({}), "package", "flat");
    expect(options.sourceRoots).toEqual({ required: true, current: [], reason: "Declare the package-relative source directories where the selected libraries are used." });
    expect(options.issue).toContain("Declare the package-relative sourceRoots");
    expect(options.extensions.find(({ id }) => id === "ui")?.options.find(({ value }) => value)?.available).toBe(false);
  });

  it("offers decision alternatives only for selected modules and explains invalid choices", () => {
    const architecture = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "xstate" }, ["src/workflows"]);
    const options = getPortableArchitectureOptions(architecture, "package", "flat");
    expect(options.decisions.map(({ id }) => id)).toEqual(["workflow-engine"]);
    expect(options.decisions[0].options.find(({ value }) => value === "xstate")?.available).toBe(true);
    const custom = options.decisions[0].options.find(({ value }) => value === "custom");
    expect(custom?.available).toBe(false);
    expect(custom?.reasons[0].message).toContain("Select XState");
  });

  it("restricts server choices to server-supported modules while retaining valid integrations", () => {
    const architecture = createPortableArchitecture({ "backend-integration": true, "workflow-state": true },
      { "workflow-engine": "xstate" });
    const options = getPortableArchitectureOptions(architecture, "node-server", "layered");
    expect(options.issue).toBeNull();
    expect(options.extensions.find(({ id }) => id === "backend-integration")?.options.find(({ value }) => value)?.available).toBe(true);
    const ui = options.extensions.find(({ id }) => id === "ui");
    expect(ui?.options.find(({ value }) => value)?.available).toBe(false);
    expect(ui?.options.find(({ value }) => value)?.reasons[0].message).toContain("unavailable in server modules");
  });
});
