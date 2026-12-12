import { describe, expect, it } from "vitest";

import {
  addRepositoryTestingOwnerScope,
  applicationTestingOwnerId,
  updateRepositoryTestingOwner,
} from "@explorer/features/seed-design/domain/repository-testing-system.js";

import type { RepositoryModelConfig, TestingSystemDeclaration } from "@monoatlas/analyzer/architecture";

const addedOwnerReason = "The owner was added by the repository editor without an established primary test suite; " +
  "declare its suite before treating testing as managed.";
const clientOwner = applicationTestingOwnerId("client");
const clientSuite: TestingSystemDeclaration["suites"][number] = {
  id: "client-unit",
  owner: clientOwner,
  kind: "unit",
  runner: "vitest",
  runnerVersion: "4.1.12",
  bridgeVersion: null,
  cwd: "client",
  config: "client/vitest.config.ts",
  command: null,
  retryPolicy: { retries: 0 },
  requiredCapabilities: ["inventory"],
  files: {
    include: ["client/tests/**/*.unit.test.ts"],
    exclude: ["client/tests/legacy.test.ts"],
  },
  timeoutMs: 1000,
  environment: "node",
  participants: [{ owner: clientOwner, kind: "real", resource: null, deployment: null,
    lifecycle: { start: null, readiness: null, cleanup: null } }],
  variants: [{ id: "default", required: true, project: null, platform: "any", shards: ["default"] }],
  prerequisites: [{ argv: ["node", "--version"], cwd: "client", timeoutMs: 1000 }],
  coverage: {
    mode: "none", metrics: [], thresholds: {}, include: ["client/src/**/*.ts"],
    exclude: [{ path: "client/src/generated.ts", reason: "Generated source." }],
  },
};

const testingSystem: TestingSystemDeclaration = {
  apiVersion: "monoatlas.testing-system/v1",
  convention: "owner-mirror/v1",
  owners: [{ owner: clientOwner, sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null }],
  suites: [clientSuite],
  gates: [{ id: "client-gate", scopeOwners: [clientOwner],
    requiredSuites: [{ suite: clientSuite.id, variants: ["default"] }], requiredCapabilities: ["inventory"],
    policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
  requirements: [{ id: "CLIENT-REQUIREMENT", owner: clientOwner, description: "Client behavior requirement.", critical: true,
    variants: ["default"], review: { required: true, reviewer: null, reviewedAt: null, scope: null } }],
  quarantine: [],
  deviations: [{ ruleId: "TEST-009", path: "client/tests/legacy.test.ts", reason: "Temporary compatibility test.",
    maintainer: "team", issue: "RA-1", expiresAt: "2027-01-01T00:00:00Z" }],
};

const config: RepositoryModelConfig = {
  catalogVersion: 1,
  workspaces: { client: { root: "client", manifest: "client/package.json" } },
  applications: { client: { workspaceId: "client", profile: { id: "react-client", version: 1 }, units: [], architecture: null, testing: null, scaffolding: null, rules: {} } },
  packages: {}, unmanaged: {}, tooling: {}, testingSystem,
};

describe("repository testing-system mutations", () => {
  it("adds an explicit unmanaged scope to a new owner and existing gates once", () => {
    const owner = applicationTestingOwnerId("admin");
    const added = addRepositoryTestingOwnerScope(config, owner);

    expect(added.testingSystem?.owners.find((entry) => entry.owner === owner)).toMatchObject({
      sourceRoots: ["src"], testRoot: "tests", management: "unmanaged", reason: addedOwnerReason,
    });
    expect(added.testingSystem?.gates[0].scopeOwners).toContain(owner);
    expect(addRepositoryTestingOwnerScope(added, owner)).toBe(added);
    expect(config.testingSystem?.owners).toHaveLength(1);
  });

  it("renames owner references and rebases repository-relative paths while retaining owner-relative roots", () => {
    const renamedOwner = applicationTestingOwnerId("storefront");
    const updated = updateRepositoryTestingOwner(config, {
      previousOwner: clientOwner, owner: renamedOwner, previousRoot: "client", root: "apps/storefront",
    });
    const updatedSystem = updated.testingSystem;

    expect(updatedSystem?.owners).toEqual([{ ...testingSystem.owners[0], owner: renamedOwner }]);
    expect(updatedSystem?.suites[0]).toMatchObject({
      owner: renamedOwner,
      cwd: "apps/storefront",
      config: "apps/storefront/vitest.config.ts",
      files: {
        include: ["apps/storefront/tests/**/*.unit.test.ts"],
        exclude: ["apps/storefront/tests/legacy.test.ts"],
      },
      participants: [{ owner: renamedOwner }],
      prerequisites: [{ cwd: "apps/storefront" }],
      coverage: {
        include: ["apps/storefront/src/**/*.ts"],
        exclude: [{ path: "apps/storefront/src/generated.ts", reason: "Generated source." }],
      },
    });
    expect(updatedSystem?.gates[0].scopeOwners).toEqual([renamedOwner]);
    expect(updatedSystem?.requirements[0].owner).toBe(renamedOwner);
    expect(updatedSystem?.deviations[0].path).toBe("apps/storefront/tests/legacy.test.ts");
    expect(config.testingSystem).toEqual(testingSystem);
  });
});
