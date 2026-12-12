import { describe, expect, it } from "vitest";

import { addTestingOwnerScope } from "#src/features/changes/application/testing-owner-scope.js";

const declaration = () => ({ owners: [{ owner: "repository", sourceRoots: ["src"], testRoot: "tests",
  management: "managed", reason: null }], suites: [], gates: [{ id: "full", scopeOwners: ["repository"], requiredSuites: [],
  requiredCapabilities: [], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }] });

describe("testing owner planning", () => {
  it("does not introduce testingSystem when the repository has no declaration", () => {
    const config = {};

    addTestingOwnerScope(config, { owner: "application:api", generatedSystem: { owners: [{ owner: "application:api" }] } });

    expect(config).toEqual({});
  });

  it("records a newly added owner as unmanaged and includes it in the existing full gate scope", () => {
    const config = { testingSystem: declaration() };

    addTestingOwnerScope(config, { owner: "package:shared", sourceRoots: ["src", "types"] });

    expect(config.testingSystem.owners.at(-1)).toMatchObject({ owner: "package:shared", sourceRoots: ["src", "types"],
      testRoot: "tests", management: "unmanaged" });
    expect(config.testingSystem.gates[0].scopeOwners).toEqual(["repository", "package:shared"]);
  });

  it("merges a generated owner suite and gate while preserving existing declarations", () => {
    const config = { testingSystem: declaration() };
    const generatedSystem = { owners: [{ owner: "application:api", sourceRoots: ["src"], testRoot: "tests",
      management: "managed", reason: null }], suites: [{ id: "api-integration", owner: "application:api", kind: "integration",
      variants: [{ id: "default", required: true }] }], gates: [{ id: "generated-primary", scopeOwners: ["application:api"],
      requiredSuites: [{ suite: "api-integration", variants: ["default"] }] }] };

    addTestingOwnerScope(config, { owner: "application:api", generatedSystem });

    expect(config.testingSystem.owners.map(({ owner }) => owner)).toEqual(["repository", "application:api"]);
    expect(config.testingSystem.suites.map(({ id }) => id)).toEqual(["api-integration"]);
    expect(config.testingSystem.gates.map(({ id }) => id)).toEqual(["full", "generated-primary-api"]);
  });
});
