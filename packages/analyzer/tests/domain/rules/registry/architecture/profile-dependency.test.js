import { describe, expect, it } from "vitest";
import { profileDependency } from "@/domain/rules/registry/architecture/profile-dependency.js";

describe("ARCH-026 profile dependency", () => {
  it("declares the explicit profile input and actionable ownership repair", () => {
    expect(profileDependency.code).toBe("ARCH-026");
    expect(profileDependency.configuration.inputs).toContainEqual(expect.objectContaining({ path: "architecture" }));
    expect(profileDependency.fix).toContain("inject");
  });
});
