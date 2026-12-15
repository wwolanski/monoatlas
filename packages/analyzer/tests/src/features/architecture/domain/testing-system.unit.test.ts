import { describe, expect, it } from "vitest";

import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { resolveRepositoryModel } from "#src/features/architecture/domain/repository-model.js";
import { testingSystemConfigSchema } from "#src/features/architecture/domain/testing-system-schema.js";
import { createVitestPolicy, evaluateTestingSystemFile, evaluateTestingSourceRoots, getTestingCapabilities, getTestingSystemProjection, inspectTestFile, managedVitestSuiteIds, proposeTestingSystem, proposeTestingSystemV2, resolveTestingExecutionPolicyRuleIds, resolveTestingFileOwner, resolveTestingSystem, resolveVitestPolicy, TESTING_SYSTEM_RULE_IDS, testingSystemCatalog, validateTestingSystemConfig } from "#src/features/architecture/domain/testing-system.js";
import type { TestingSystemDeclaration, TestingSystemV3Declaration } from "#src/features/architecture/domain/testing-system.types.js";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
type Declaration = Mutable<TestingSystemDeclaration>;
const clientFixture = repositoryModelConfig({ apps: [{ id: "client", workspaceId: "client", root: "apps/client", units: [] }],
  packages: [], servers: [], unmanaged: [] });
const model = resolveRepositoryModel({
  ...clientFixture,
  workspaces: { ...clientFixture.workspaces, server: { root: "services/server", manifest: null } },
  technical: { server: { workspaceId: "server", language: "python", reason: "Server fixture" } },
});
const declaration: Declaration = {
  apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
  owners: [
    { owner: "application:client", sourceRoots: ["src", "extension/background"], testRoot: "tests", management: "managed", reason: null },
    { owner: "technical:server", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null },
    { owner: "repository", sourceRoots: ["scripts"], testRoot: "tests", management: "managed", reason: null },
  ],
  suites: (["application:client", "technical:server", "repository"] as const).map((owner) => ({
    id: `main-${owner === "repository" ? "repository" : owner.split(":")[1]}`, owner, kind: "unit", runner: owner.startsWith("technical:") ? "external" : "vitest",
    runnerVersion: owner.startsWith("technical:") ? "pytest/9.0.2" : "5.1.2",
    bridgeVersion: owner.startsWith("technical:") ? "monoatlas.test-bridge/v1" : null, cwd: ".", config: null,
    command: owner.startsWith("technical:") ? { executable: "python", args: ["-m", "pytest"] } : null,
    retryPolicy: { retries: 0 }, requiredCapabilities: ["inventory", "discovery", "results"],
    files: { include: ["tests/**/*.unit.test.*"], exclude: [] }, timeoutMs: 30000, environment: "node",
    participants: [], variants: [{ id: "default", required: true, project: null, platform: "any", shards: ["all"] }],
    prerequisites: [], coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
  })),
  gates: [], requirements: [], quarantine: [], deviations: [],
};
const vitestPolicy = createVitestPolicy(1);

describe("testing system model", () => {
  it("resolves owner-relative test root collisions only when both workspace roots are known", () => {
    const collisions = (input: Declaration, repository?: typeof model) =>
      validateTestingSystemConfig(input, repository).filter(({ code }) => code === "test-root-collision");
    expect(collisions(declaration)).toEqual([]);
    expect(collisions(declaration, model)).toEqual([]);
    const shared = structuredClone(declaration);
    shared.owners[2].testRoot = "apps/client/TESTS";
    expect(collisions(shared, model)).toHaveLength(1);
  });

  it("publishes one required mirror convention and no layout alternative", () => {
    expect((testingSystemConfigSchema.properties!.convention as { const: string }).const).toBe("owner-mirror/v1");
    expect(testingSystemConfigSchema.properties).not.toHaveProperty("layout");
  });

  it("publishes the complete closed rule-by-runner matrix including not-applicable cells", () => {
    expect(TESTING_SYSTEM_RULE_IDS).toHaveLength(36);
    for (const id of [...TESTING_SYSTEM_RULE_IDS, ...Object.keys(testingSystemCatalog.ruleRunners).filter((value) => value.startsWith("VITEST-"))]) {
      expect(Object.keys(testingSystemCatalog.ruleRunners[id])).toEqual(["vitest", "node-test", "playwright", "external"]);
    }
    expect(testingSystemCatalog.ruleRunners["VITEST-001"]["node-test"]).toBe("supported");
    expect(testingSystemCatalog.ruleRunners["VITEST-016"]["node-test"]).toBe("not-applicable");
    expect(testingSystemCatalog.ruleRunners["TEST-036"].playwright).toBe("supported");
    expect(testingSystemCatalog.ruleIds.sourceRootExists).toBe("TEST-037");
    for (const id of ["TEST-038", "TEST-039", "TEST-040", "TEST-041", "TEST-044", "TEST-046", "TEST-047", "TEST-048", "TEST-049"]) {
      expect(testingSystemCatalog.ruleRunners[id]).toEqual({ vitest: "supported", "node-test": "not-applicable", playwright: "not-applicable", external: "not-applicable" });
    }
  });

  it("accepts the frozen full declaration and rejects a hidden layout selector", () => {
    expect(validateDeclarations(testingSystemConfigSchema, declaration)).toEqual([]);
    expect(validateDeclarations(testingSystemConfigSchema, { ...declaration, layout: "colocated" })
      .map(({ code }) => code)).toContain("additionalProperties");
  });

  it("rejects v3-only executionPolicy fields under legacy schema versions", () => {
    const v1WithPolicy = { ...declaration, suites: declaration.suites.map((suite) => ({ ...suite, executionPolicy: null })) };
    expect(validateDeclarations(testingSystemConfigSchema, v1WithPolicy)).not.toEqual([]);
    const v2WithPolicy = { ...proposeTestingSystemV2(declaration, null),
      suites: declaration.suites.map((suite) => ({ ...suite, executionPolicy: null })) };
    expect(validateDeclarations(testingSystemConfigSchema, v2WithPolicy)).not.toEqual([]);
  });

  it("preserves v1 and validates an explicit v2 Vitest policy choice", () => {
    expect(validateDeclarations(testingSystemConfigSchema, declaration)).toEqual([]);
    expect(validateTestingSystemConfig(declaration, model)).toEqual([]);

    const migrated = proposeTestingSystemV2(declaration, vitestPolicy);
    expect(migrated).toMatchObject({ apiVersion: "monoatlas.testing-system/v2", vitestPolicy });
    expect(validateDeclarations(testingSystemConfigSchema, migrated)).toEqual([]);
    expect(validateTestingSystemConfig(migrated, model)).toEqual([]);
    expect(resolveVitestPolicy(resolveTestingSystem(model, migrated))).toEqual(vitestPolicy);
    expect(declaration.apiVersion).toBe("monoatlas.testing-system/v1");
    expect(resolveVitestPolicy(declaration)).toBeNull();

    const optedOut = proposeTestingSystemV2(declaration, null);
    expect(validateDeclarations(testingSystemConfigSchema, optedOut)).toEqual([]);
    expect(resolveVitestPolicy(optedOut)).toBeNull();
    const incomplete = { ...optedOut };
    delete incomplete.vitestPolicy;
    expect(validateDeclarations(testingSystemConfigSchema, incomplete).map(({ field }) => field)).toContain("vitestPolicy");
    expect(validateTestingSystemConfig(incomplete, model)
      .map(({ code }) => code)).toContain("required");
  });

  it("validates v3 suite execution policy and resolves the independently activated rule matrix", () => {
    const executionPolicy = {
      environmentProof: "project" as const, maxWorkers: 2, maxConcurrency: 3,
      budget: { reserveCpu: 1, reserveMiB: 512, workerMiB: 1024 },
    };
    const v3: TestingSystemV3Declaration = {
      ...declaration,
      apiVersion: "monoatlas.testing-system/v3",
      vitestPolicy,
      suites: declaration.suites.map((suite) => ({
        ...suite,
        executionPolicy: suite.runner === "external" ? null : executionPolicy,
      })),
    };
    expect(validateDeclarations(testingSystemConfigSchema, v3)).toEqual([]);
    expect(validateTestingSystemConfig(v3, model)).toEqual([]);
    const resolved = resolveTestingSystem(model, v3);
    expect(resolveVitestPolicy(resolved)).toEqual(vitestPolicy);
    expect(resolveTestingExecutionPolicyRuleIds(resolved, "main-client")).toEqual([
      "TEST-050", "TEST-051", "TEST-052", "VITEST-040", "TEST-053", "TEST-054", "TEST-055",
    ]);
    expect(resolveTestingExecutionPolicyRuleIds(resolved, "main-server")).toEqual([]);
    const projection = getTestingSystemProjection(resolved);
    expect(projection.owners[0].ruleApplications.find(({ ruleId }) => ruleId === "TEST-054"))
      .toMatchObject({ activation: { status: "active" }, parameters: { suiteIds: ["main-client"], executionPolicies: { "main-client": executionPolicy } } });

    const executionOptOut: TestingSystemV3Declaration = {
      ...v3, suites: v3.suites.map((suite) => ({ ...suite, executionPolicy: suite.runner === "vitest" ? null : suite.executionPolicy })),
    };
    expect(resolveTestingExecutionPolicyRuleIds(resolveTestingSystem(model, executionOptOut), "main-client"))
      .toEqual(["TEST-050", "TEST-051", "TEST-052", "VITEST-040"]);
    const unmanagedVitest: TestingSystemV3Declaration = {
      ...executionOptOut,
      owners: executionOptOut.owners.map((owner) => owner.owner === "application:client"
        ? { ...owner, management: "unmanaged" as const, reason: "The suite is not managed." } : owner),
    };
    expect(resolveTestingExecutionPolicyRuleIds(resolveTestingSystem(model, unmanagedVitest), "main-client")).toEqual([]);
    const noExecutionLimits: TestingSystemV3Declaration = {
      ...v3,
      suites: v3.suites.map((suite) => suite.runner === "external" ? suite : ({
        ...suite, executionPolicy: { environmentProof: "none", maxWorkers: null, maxConcurrency: null, budget: null },
      })),
    };
    expect(resolveTestingExecutionPolicyRuleIds(resolveTestingSystem(model, noExecutionLimits), "main-client"))
      .toEqual(["TEST-050", "TEST-051", "TEST-052", "VITEST-040"]);

    const optedOut: TestingSystemV3Declaration = {
      ...v3, vitestPolicy: null,
      suites: v3.suites.map((suite) => ({ ...suite, executionPolicy: suite.runner === "vitest" ? null : suite.executionPolicy })),
    };
    expect(validateTestingSystemConfig(optedOut, model)).toEqual([]);
    expect(resolveTestingExecutionPolicyRuleIds(resolveTestingSystem(model, optedOut), "main-client")).toEqual([]);

    const missingPolicy = { ...v3, suites: v3.suites.map(({ executionPolicy, ...suite }) => {
      if (executionPolicy === undefined) throw new Error("Expected the fixture to declare its execution policy.");
      return suite;
    }) };
    // @ts-expect-error a v3 declaration cannot omit the suite policy in TypeScript.
    const invalidV3Type: TestingSystemV3Declaration = missingPolicy;
    void invalidV3Type;
    expect(validateDeclarations(testingSystemConfigSchema, missingPolicy).map(({ field }) => field))
      .toContain("suites.0.executionPolicy");
    const invalidBudget: TestingSystemV3Declaration = {
      ...v3,
      suites: v3.suites.map((suite) => suite.runner === "external" ? suite : ({
        ...suite, executionPolicy: { ...executionPolicy, budget: { ...executionPolicy.budget, workerMiB: 0 } },
      })),
    };
    expect(validateTestingSystemConfig(invalidBudget, model).map(({ code }) => code)).toContain("invalid-execution-policy");
    const invalidRunnerPolicy: TestingSystemV3Declaration = {
      ...v3,
      suites: v3.suites.map((suite) => suite.runner === "external" ? suite : ({
        ...suite, runner: "node-test", executionPolicy,
      })),
    };
    expect(validateDeclarations(testingSystemConfigSchema, invalidRunnerPolicy)).not.toEqual([]);
    expect(validateTestingSystemConfig(invalidRunnerPolicy, model).map(({ code }) => code))
      .toContain("runner-environment-proof");
    const externalPolicy: TestingSystemV3Declaration = {
      ...v3,
      suites: v3.suites.map((suite) => suite.runner === "external" ? ({ ...suite, executionPolicy }) : suite),
    };
    expect(validateDeclarations(testingSystemConfigSchema, externalPolicy)).not.toEqual([]);
    const unsupportedConcurrency: TestingSystemV3Declaration = {
      ...v3,
      suites: v3.suites.map((suite) => suite.runner === "external" ? suite : ({
        ...suite, runner: "node-test", executionPolicy: { ...executionPolicy, environmentProof: "none" },
      })),
    };
    expect(validateDeclarations(testingSystemConfigSchema, unsupportedConcurrency)).not.toEqual([]);
    const inactiveVitestPolicy: TestingSystemV3Declaration = {
      ...v3, vitestPolicy: null,
      suites: v3.suites.map((suite) => suite.runner === "vitest" ? ({ ...suite, executionPolicy }) : suite),
    };
    expect(validateDeclarations(testingSystemConfigSchema, inactiveVitestPolicy)).not.toEqual([]);
  });

  it("creates a supported policy only from a positive safe worker limit and lists managed Vitest suites", () => {
    expect(createVitestPolicy(4)).toEqual({ ...vitestPolicy, nestedAnalysis: { matlasCheckMaxWorkers: 4 } });
    for (const limit of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN]) {
      expect(() => createVitestPolicy(limit)).toThrow("matlasCheckMaxWorkers must be a positive safe integer.");
    }
    expect(managedVitestSuiteIds(declaration)).toEqual(["main-client", "main-repository"]);
  });

  it("rejects unsupported Vitest profile combinations and additional policy keys", () => {
    const unsupported = proposeTestingSystemV2(declaration, {
      ...vitestPolicy, execution: { ...vitestPolicy.execution, pool: "threads" as "forks" },
    });
    expect(validateDeclarations(testingSystemConfigSchema, unsupported).length).toBeGreaterThan(0);
    expect(validateTestingSystemConfig(unsupported, model).map(({ code }) => code)).toContain("invalid-vitest-policy");
    expect(() => resolveTestingSystem(model, unsupported)).toThrow("Invalid testing system:\n- testingSystem.vitestPolicy: Declare the supported all-managed-vitest profile with forks, isolation, file parallelism, sequential cases, and a positive nested analysis worker limit.");
    const legacyWithPolicy = { ...declaration, vitestPolicy };
    expect(validateDeclarations(testingSystemConfigSchema, legacyWithPolicy).length).toBeGreaterThan(0);
    expect(validateTestingSystemConfig(legacyWithPolicy, model).map(({ code }) => code)).toContain("v1-policy-not-supported");
    expect(() => resolveTestingSystem(model, legacyWithPolicy)).toThrow("Invalid testing system:\n- testingSystem.vitestPolicy: Vitest policy declarations require monoatlas.testing-system/v2.");
  });

  it("validates explicit source-root kinds, generated phases, and active variants", () => {
    const configured = structuredClone(declaration);
    configured.owners[0].sourceRootKinds = { src: "directory", "extension/background": "directory" };
    configured.owners[0].generatedSourceRoots = ["extension/background"];
    configured.owners[0].sourceRootVariants = { src: ["default"] };
    expect(validateDeclarations(testingSystemConfigSchema, configured)).toEqual([]);
    expect(validateTestingSystemConfig(configured, model)).toEqual([]);

    configured.owners[0].sourceRootKinds.missing = "file";
    configured.owners[0].generatedSourceRoots.push("missing");
    configured.owners[0].sourceRootVariants.src = ["unknown"];
    const codes = validateTestingSystemConfig(configured, model).map(({ code }) => code);
    expect(codes).toEqual(expect.arrayContaining(["undeclared-source-root", "unknown-variant"]));
  });

  it("checks source-root presence, explicit kinds, and generated roots as unknown before build", () => {
    const system = resolveTestingSystem(model, declaration);
    const findings = evaluateTestingSourceRoots(system, [
      { owner: "application:client", path: "apps/client/src", variant: "default", expectedKind: "directory",
        actualKind: "missing", status: "absent", generated: false },
      { owner: "application:client", path: "apps/client/extension/background", variant: "default", expectedKind: "file-or-directory",
        actualKind: "file", status: "present", generated: false },
      { owner: "application:client", path: "apps/client/extension/background", variant: "default", expectedKind: "directory",
        actualKind: "missing", status: "unknown", generated: true },
    ]);
    expect(findings.map(({ status }) => status)).toEqual(["violation", "passed", "unknown"]);
    expect(findings[0]).toMatchObject({ ruleId: "TEST-037", file: "apps/client/src", expected: "directory in variant default", observed: "missing" });
    expect(findings[2].reason).toContain("build prerequisite");
  });

  it("projects the TEST-037 declaration, kind, generated phase, and selected variant for inspection", () => {
    const config = structuredClone(declaration);
    config.owners[0].sourceRootKinds = { src: "directory" };
    config.owners[0].generatedSourceRoots = ["src"];
    config.owners[0].sourceRootVariants = { src: ["default"] };
    const system = resolveTestingSystem(model, config);
    const projected = getTestingSystemProjection(system).owners.find(({ owner }) => owner === "application:client");
    const rule = projected!.ruleApplications.find(({ ruleId }) => ruleId === "TEST-037");

    expect(rule).toMatchObject({ activation: { status: "active" }, parameters: {
      sourceRoots: ["apps/client/src", "apps/client/extension/background"], sourceRootKinds: { src: "directory" },
      generatedSourceRoots: ["src"], sourceRootVariants: { src: ["default"] },
    } });
  });

  it.each(["24.22.1", "24.22.2", "24.23.0", "26.12.1", "26.12.2", "26.13.0"])("accepts exact Node runner version %s within a supported line", (runnerVersion) => {
    const config = structuredClone(declaration);
    Object.assign(config.suites[0], { runner: "node-test", runnerVersion });
    expect(validateTestingSystemConfig(config, model)).toEqual([]);
  });

  it.each(["22.23.4", "24.22.0", "25.0.0", "26.12.0", "27.0.0"])("rejects Node runner version %s outside the supported lines", (runnerVersion) => {
    const config = structuredClone(declaration);
    Object.assign(config.suites[0], { runner: "node-test", runnerVersion });
    expect(validateTestingSystemConfig(config, model)).toContainEqual(expect.objectContaining({
      code: "unsupported-runner-version", field: "testingSystem.suites.0.runnerVersion",
    }));
  });

  it("requires an exact Vitest version instead of a range", () => {
    const config = structuredClone(declaration);
    config.suites[0].runnerVersion = "^5.1.2";
    expect(validateTestingSystemConfig(config, model)).toContainEqual(expect.objectContaining({ code: "exact-runner-version-required" }));
  });

  it.each(["4.1.12", "5.1.1", "5.1.3"])("rejects Vitest runner version %s outside the pinned version", (runnerVersion) => {
    const config = structuredClone(declaration);
    config.suites[0].runnerVersion = runnerVersion;
    expect(validateTestingSystemConfig(config, model)).toContainEqual(expect.objectContaining({ code: "unsupported-runner-version", message: expect.stringContaining("5.1.2") }));
  });

  it.each(["24.x", ">=24.22.1", "26.13.0-beta.1", "024.22.1", "24.022.1", "24.22.01"])("requires an exact stable Node runner version instead of %s", (runnerVersion) => {
    const config = structuredClone(declaration);
    Object.assign(config.suites[0], { runner: "node-test", runnerVersion });
    expect(validateTestingSystemConfig(config, model)).toContainEqual(expect.objectContaining({ code: "exact-runner-version-required" }));
  });

  it("accepts only environment variable classifications and required-presence flags", () => {
    const withEnvironment = { ...declaration, suites: declaration.suites.map((suite) => ({ ...suite,
      environmentVariables: { API_URL: { classification: "public", required: true }, API_TOKEN: { classification: "secret", required: true } },
    })) };
    expect(validateDeclarations(testingSystemConfigSchema, withEnvironment)).toEqual([]);
    const withValue = { ...declaration, suites: declaration.suites.map((suite) => ({ ...suite,
      environmentVariables: { API_TOKEN: "never-store-values-in-config" },
    })) };
    expect(validateDeclarations(testingSystemConfigSchema, withValue).length).toBeGreaterThan(0);
  });

  it("rejects native commands and Node configurations instead of silently ignoring them", () => {
    const nativeCommand = structuredClone(declaration);
    nativeCommand.suites[0].command = { executable: "custom-vitest", args: [] };
    expect(validateTestingSystemConfig(nativeCommand, model).map(({ code }) => code)).toContain("native-command-not-supported");
    const nodeConfig = structuredClone(declaration);
    Object.assign(nodeConfig.suites[0], { runner: "node-test", runnerVersion: testingSystemCatalog.runnerVersions["node-test"][0], config: "node-test.config.json" });
    expect(validateTestingSystemConfig(nodeConfig, model).map(({ code }) => code)).toContain("node-config-not-supported");
  });

  it.each([
    [{ kind: "resource", owner: "application:client", resource: null }, "resource-identity-required"],
    [{ owner: "application:missing" }, "undeclared-participant"],
    [{ deployment: { id: null, immutable: false, reason: null } }, "deployment-limitation-required"],
    [{ lifecycle: { start: { executable: "node", args: ["server.js"] }, readiness: null, cleanup: null } }, "lifecycle-incomplete"],
    [{ lifecycle: { start: null, readiness: { kind: "command", command: null, target: null, timeoutMs: 1000, intervalMs: 10 }, cleanup: null } }, "command-readiness-required"],
    [{ lifecycle: { start: null, readiness: { kind: "http", command: null, target: null, timeoutMs: 1000, intervalMs: 10 }, cleanup: null } }, "endpoint-readiness-required"],
  ])("returns a structured participant preflight issue: %s", (overrides, code) => {
    const invalid = structuredClone(declaration);
    Object.assign(invalid.suites[0], { participants: [{ owner: "application:client", kind: "real", resource: null, deployment: null,
      lifecycle: { start: null, readiness: null, cleanup: null }, ...overrides }] });
    expect(validateTestingSystemConfig(invalid, model)).toContainEqual(expect.objectContaining({ code,
      field: expect.stringContaining("testingSystem.suites.0.participants.0") }));
  });

  it("resolves app and repository roots from the repository model", () => {
    const system = resolveTestingSystem(model, declaration);
    expect(system.owners.map(({ owner, root, sourceRoots, testRoot }) => ({ owner, root, sourceRoots, testRoot }))).toEqual([
      { owner: "application:client", root: "apps/client", sourceRoots: ["apps/client/src", "apps/client/extension/background"], testRoot: "apps/client/tests" },
      { owner: "technical:server", root: "services/server", sourceRoots: ["services/server/src"], testRoot: "services/server/tests" },
      { owner: "repository", root: ".", sourceRoots: ["scripts"], testRoot: "tests" },
    ]);
  });

  it("allows a root owner to mirror its direct responsibility under root tests without a tests/tests tree", () => {
    const rootModel = resolveRepositoryModel(repositoryModelConfig({
      apps: [{ id: "root-app", workspaceId: "root", root: ".", units: [] }], packages: [], servers: [], unmanaged: [],
    }));
    const rootDeclaration: Declaration = { ...declaration,
      owners: [{ owner: "application:root-app", sourceRoots: ["."], testRoot: "tests", management: "managed", reason: null }],
      suites: [declaration.suites[0] && { ...declaration.suites[0], id: "root-app-tests", owner: "application:root-app" }],
    };
    const system = resolveTestingSystem(rootModel, rootDeclaration);
    const inspected = inspectTestFile(system, { path: "tests/serializer.unit.test.js", owner: "application:root-app",
      level: "unit", targets: [{ owner: "application:root-app" }] });
    expect(inspected.expectedPath).toBe("tests");
    expect(inspected.location.status).toBe("matched");
  });

  it("proposes explicit ownership without fabricating test files, suites, or requirements", () => {
    const proposed = proposeTestingSystem({ ...model,
      applications: [{ ...model.applications[0], paths: { ...model.applications[0].paths, source: "apps/client/src", tests: "apps/client/tests" } }],
    }, { sourceRootsByOwner: { "repository": ["scripts"], "technical:server": ["src"] } });
    expect(proposed.owners.find(({ owner }) => owner === "application:client")).toMatchObject({
      sourceRoots: ["src"], testRoot: "tests", management: "managed",
    });
    expect(proposed.suites).toEqual([]);
    expect(proposed.requirements).toEqual([]);
    expect(proposed.owners.find(({ owner }) => owner === "technical:server")!.management).toBe("managed");
  });

  it("mirrors local responsibilities while keeping cross-owner cases at repository tests", () => {
    const system = resolveTestingSystem(model, declaration);
    const local = inspectTestFile(system, { path: "apps/client/tests/src/orders/domain/total.unit.test.ts",
      owner: "application:client", level: "unit", targets: [{ owner: "application:client", responsibility: "src/orders" }] });
    expect(local.expectedPath).toBe("apps/client/tests/src/orders");
    expect(local.location.status).toBe("matched");

    const crossOwner = inspectTestFile(system, { path: "tests/integration/client-server.integration.test.ts",
      owner: "repository", level: "integration", targets: [{ owner: "application:client" }, { owner: "technical:server" }] });
    expect(crossOwner.expectedPath).toBe("tests/integration");
    expect(crossOwner.location.status).toBe("matched");
  });

  it("places cross-owner scenarios with an explicitly selected execution host", () => {
    const hostModel = { ...model, technical: [...model.technical,
      { ...model.technical[0], id: "plugin", workspaceId: "plugin", root: "services/server/plugin", language: "csharp", owner: { kind: "technical" as const, technicalId: "plugin", workspaceId: "plugin" } }] };
    const suite: Declaration["suites"][number] = { ...declaration.suites[1], id: "bridge", kind: "integration", cwd: "services/server",
      crossOwnerPlacement: "suite-owner", files: { include: ["services/server/**/*.integration.test.mjs"],
        exclude: ["**/excluded.integration.test.mjs"] } };
    const config: Declaration = { ...declaration, owners: [...declaration.owners,
      { owner: "technical:plugin", sourceRoots: ["src"], testRoot: "tests", management: "no-executable", reason: "Tested by the host." }],
    suites: [...declaration.suites, suite] };
    const system = resolveTestingSystem(hostModel, config);
    const input: Parameters<typeof inspectTestFile>[1] = { path: "services/server/tests/integration/bridge/runtime.integration.test.mjs", level: "integration",
      targets: [{ owner: "technical:server" }, { owner: "technical:plugin" }] };
    expect(inspectTestFile(system, input)).toMatchObject({ owner: "technical:server", targets: input.targets,
      expectedPath: "services/server/tests/integration", location: { status: "matched", hostSuiteId: "bridge" } });
    const overlap = resolveTestingSystem(hostModel, { ...config, suites: [...config.suites, { ...suite, id: "overlap" }] });
    expect(inspectTestFile(overlap, { ...input, suiteId: "bridge" }))
      .toMatchObject({ expectedPath: "tests/integration", location: { status: "misplaced" } });
    expect(inspectTestFile(system, { ...input, path: "services/server/tests/integration/excluded.integration.test.mjs" }))
      .toMatchObject({ expectedPath: "tests/integration", location: { status: "misplaced" } });
    expect(inspectTestFile(system, { ...input, path: "services/server/plugin/tests/integration/runtime.integration.test.mjs" }))
      .toMatchObject({ owner: "technical:plugin", expectedPath: "tests/integration", location: { status: "misplaced" } });
    expect(inspectTestFile(system, { ...input, level: "e2e" })).toMatchObject({ expectedPath: "tests/e2e" });
    const e2e = resolveTestingSystem(hostModel, { ...config, suites: [...config.suites,
      { ...suite, id: "host-e2e", kind: "e2e", files: { include: ["services/server/tests/e2e/**/*.e2e.test.mjs"], exclude: [] } }] });
    expect(inspectTestFile(e2e, { ...input, path: "services/server/tests/e2e/runtime.e2e.test.mjs", level: "e2e" }))
      .toMatchObject({ expectedPath: "services/server/tests/e2e", location: { status: "matched", hostSuiteId: "host-e2e" } });
    expect(validateTestingSystemConfig({ ...config, suites: [{ ...suite, cwd: "." }] }, hostModel))
      .toContainEqual(expect.objectContaining({ code: "invalid-cross-owner-host" }));
  });

  it("assigns a nested package test to the deepest declared owner even when a parent suite selects it", () => {
    const nestedModel = { ...model, packages: resolveRepositoryModel(repositoryModelConfig({ packages: [{ id: "nested", workspaceId: "nested", name: "@app/nested", root: "apps/client/packages/nested", capabilities: ["node"] }], apps: [], servers: [], unmanaged: [] })).packages };
    const nestedDeclaration: Declaration = { ...declaration,
      owners: [...declaration.owners, { owner: "package:nested", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null }],
      suites: [...declaration.suites, { ...declaration.suites[0], id: "nested", owner: "package:nested" }],
    };
    const system = resolveTestingSystem(nestedModel, nestedDeclaration);
    expect(resolveTestingFileOwner(system, "apps/client/packages/nested/tests/src/format.unit.test.ts", { suiteId: "main-client" }))
      .toMatchObject({ status: "resolved", owner: "package:nested", source: "path" });
  });

  it("rejects undeclared owners, reserved roots, and case-insensitive duplicate roots", () => {
    const unknown = validateTestingSystemConfig({ ...declaration,
      owners: declaration.owners.map((entry) => entry.owner === "application:client" ? { ...entry, owner: "package:missing" } : entry),
    }, model);
    expect(unknown.map(({ code }) => code)).toContain("unknown-owner");

    const reserved = validateTestingSystemConfig({ ...declaration,
      owners: declaration.owners.map((entry) => entry.owner === "application:client" ? { ...entry, sourceRoots: ["integration"] } : entry),
    }, model);
    expect(reserved.map(({ code }) => code)).toContain("reserved-root");

    const caseCollision = validateTestingSystemConfig({ ...declaration,
      owners: declaration.owners.map((entry) => entry.owner === "application:client" ? { ...entry, sourceRoots: ["src", "SRC"] } : entry),
    }, model);
    expect(caseCollision.map(({ code }) => code)).toContain("case-collision");
  });

  it("keeps omitted production owners and managed owners without suites out of passed scope", () => {
    const omitted = validateTestingSystemConfig({ ...declaration,
      owners: declaration.owners.filter(({ owner }) => owner !== "technical:server"),
    }, model);
    expect(omitted.map(({ code }) => code)).toContain("owner-not-declared");

    const suiteMissing = validateTestingSystemConfig({ ...declaration,
      suites: declaration.suites.filter(({ owner }) => owner !== "application:client"),
    }, model);
    expect(suiteMissing.map(({ code }) => code)).toContain("suite-not-declared");
  });

  it("requires critical requirements to name variants, request review, and belong to a gate scope", () => {
    const withCritical = validateTestingSystemConfig({ ...declaration, requirements: [{
      id: "ORDER-PERSISTS", owner: "application:client", description: "An order remains available after refresh.",
      critical: true, variants: [], review: { required: false, reviewer: null, reviewedAt: null, scope: null },
    }] }, model);
    expect(withCritical.map(({ code }) => code)).toEqual(expect.arrayContaining([
      "critical-variants-required", "critical-review-required", "critical-requirement-no-gate",
    ]));
  });

  it("does not cascade field errors when a scenario header is missing", () => {
    const system = resolveTestingSystem(model, declaration);
    const findings = evaluateTestingSystemFile(system, { path: "apps/client/tests/integration/orders.integration.test.ts",
      role: "test", executable: true, language: "typescript", owner: "application:client", level: "integration",
      targets: [{ owner: "application:client" }], scenario: { facts: { headerCount: 0, positionValid: false, syntaxValid: false, declared: {}, targetRefs: [], requirementRefs: [] } },
    });
    expect(findings.find(({ ruleId }) => ruleId === "TEST-013")!.status).toBe("violation");
    expect(findings.filter(({ ruleId }) => Number(ruleId.slice(-3)) >= 17 && Number(ruleId.slice(-3)) <= 24)
      .every(({ status }) => status === "unknown")).toBe(true);
  });

  it("checks scenario ID uniqueness against active test roles but excludes explicit payload roles", () => {
    const system = resolveTestingSystem(model, declaration);
    const scenarioId = "order-persists-after-reload";
    const active: Parameters<typeof evaluateTestingSystemFile>[1] = { path: "apps/client/tests/integration/order.integration.test.ts", role: "test", executable: true,
      language: "typescript", owner: "application:client", level: "integration", targets: [{ owner: "application:client" }],
      scenario: { facts: { headerCount: 1, positionValid: true, syntaxValid: true,
        declared: { scenarioId: true }, scenarioId, targetRefs: [], requirementRefs: [] } } };
    const payloads = ["fixture", "generated", "vendor", "support", "output", "snapshot", "setup", "setup-config", "production"].map((role, index) => ({
      ...active, path: `apps/client/tests/metadata-copy-${index}.ts`, role, executable: true, candidate: false,
    }));
    const unique = evaluateTestingSystemFile(system, active, { allFiles: [active, ...payloads] });
    expect(unique.find(({ ruleId }) => ruleId === "TEST-024")!.status).toBe("passed");

    const activeDuplicate = { ...active, path: "apps/client/tests/integration/order-copy.integration.test.ts" };
    const duplicate = evaluateTestingSystemFile(system, active, { allFiles: [active, activeDuplicate, ...payloads] });
    expect(duplicate.find(({ ruleId }) => ruleId === "TEST-024")!.status).toBe("violation");

    const roleOnlyActive = { ...active };
    const roleOnlyDuplicate = { ...activeDuplicate };
    Reflect.deleteProperty(roleOnlyActive, "executable");
    Reflect.deleteProperty(roleOnlyDuplicate, "executable");
    const roleOnlyFindings = evaluateTestingSystemFile(system, roleOnlyActive,
      { allFiles: [roleOnlyActive, roleOnlyDuplicate, ...payloads] });
    expect(roleOnlyFindings.find(({ ruleId }) => ruleId === "TEST-024")!.status).toBe("violation");
  });

  it("checks Python and C# naming profiles and leaves unprofiled languages unknown", () => {
    const system = resolveTestingSystem(model, declaration);
    const python = evaluateTestingSystemFile(system, { path: "services/server/tests/python/test_reader.py",
      role: "test", executable: true, language: "python", owner: "technical:server", level: "unit", targets: [{ owner: "technical:server" }] });
    expect(python.find(({ ruleId }) => ruleId === "TEST-009")!.status).toBe("passed");
    const badPython = evaluateTestingSystemFile(system, { path: "services/server/tests/python/reader.py",
      role: "test", executable: true, language: "python", owner: "technical:server", level: "unit", targets: [{ owner: "technical:server" }] });
    expect(badPython.find(({ ruleId }) => ruleId === "TEST-009")!.status).toBe("violation");
    const csharp = evaluateTestingSystemFile(system, { path: "services/server/tests/csharp/ReaderTests.cs",
      role: "test", executable: true, language: "csharp", owner: "technical:server", level: "unit", targets: [{ owner: "technical:server" }] });
    expect(csharp.find(({ ruleId }) => ruleId === "TEST-009")!.status).toBe("passed");
    const unknown = evaluateTestingSystemFile(system, { path: "services/server/tests/go/reader_test.go",
      role: "test", executable: true, language: "go", owner: "technical:server", level: "unit", targets: [{ owner: "technical:server" }] });
    expect(unknown.find(({ ruleId }) => ruleId === "TEST-009")!.status).toBe("unknown");
  });

  it("makes non-JS runner gaps visible and gives Playwright no automatic coverage capability", () => {
    expect(getTestingCapabilities("external", "python").unavailable).toContain("quality");
    expect(getTestingCapabilities("playwright", "typescript").unavailable).toContain("coverage");
  });

  it("projects independent rule controls and declarations without claiming execution", () => {
    const system = resolveTestingSystem(model, declaration);
    const projection = getTestingSystemProjection(system, {
      "TEST-009": false,
      "TEST-010": { enabled: true, severity: "error", exceptions: [] },
    });
    const owner = projection.owners.find(({ owner }) => owner === "application:client");
    const nameRule = owner!.ruleApplications.find(({ ruleId }) => ruleId === "TEST-009");
    const ownerRule = owner!.ruleApplications.find(({ ruleId }) => ruleId === "TEST-010");
    const headerRule = owner!.ruleApplications.find(({ ruleId }) => ruleId === "TEST-013");
    expect(nameRule!.controls.enabled).toBe(false);
    expect(ownerRule!.controls).toMatchObject({ enabled: true, severity: "error" });
    expect(headerRule!.activation.status).toBe("not-applicable");
    expect(nameRule!.execution.status).toBe("not-run");
    expect(projection.execution.status).toBe("not-run");

    const ownerOverrides = getTestingSystemProjection(system, { "TEST-009": false }, {
      "application:client": { "TEST-009": { enabled: true, severity: "warning" } },
    });
    expect(ownerOverrides.owners.find(({ owner }) => owner === "application:client")!.ruleApplications
      .find(({ ruleId }) => ruleId === "TEST-009")!.controls).toMatchObject({ enabled: true, severity: "warning" });
    expect(ownerOverrides.owners.find(({ owner }) => owner === "repository")!.ruleApplications
      .find(({ ruleId }) => ruleId === "TEST-009")!.controls.enabled).toBe(false);
  });

  it("projects Vitest policy activation, suite filtering, and parameters only from explicit v2 choices", () => {
    const active = resolveTestingSystem(model, proposeTestingSystemV2(declaration, vitestPolicy));
    const projection = getTestingSystemProjection(active);
    const client = projection.owners.find(({ owner }) => owner === "application:client")!;
    const clientRule = client.ruleApplications.find(({ ruleId }) => ruleId === "VITEST-032")!;
    expect(clientRule).toMatchObject({ activation: { status: "active" }, parameters: {
      suiteIds: ["main-client"], vitestPolicy,
    }, execution: { status: "not-run" } });
    const server = projection.owners.find(({ owner }) => owner === "technical:server")!;
    expect(server.ruleApplications.find(({ ruleId }) => ruleId === "VITEST-032"))
      .toMatchObject({ activation: { status: "not-applicable" }, parameters: { suiteIds: [], vitestPolicy } });
    expect(client.ruleApplications.find(({ ruleId }) => ruleId === "TEST-046"))
      .toMatchObject({ activation: { status: "active" }, parameters: { suiteIds: ["main-client"], vitestPolicy } });
    expect(server.ruleApplications.find(({ ruleId }) => ruleId === "TEST-046"))
      .toMatchObject({ activation: { status: "not-applicable" }, parameters: { suiteIds: [], vitestPolicy } });

    const v1 = getTestingSystemProjection(resolveTestingSystem(model, declaration));
    expect(v1.owners[0].ruleApplications.find(({ ruleId }) => ruleId === "VITEST-032"))
      .toMatchObject({ activation: { status: "not-applicable" }, parameters: { vitestPolicy: null } });
    const optedOut = getTestingSystemProjection(resolveTestingSystem(model, proposeTestingSystemV2(declaration, null)));
    expect(optedOut.owners[0].ruleApplications.find(({ ruleId }) => ruleId === "VITEST-032"))
      .toMatchObject({ activation: { status: "not-applicable" }, parameters: { vitestPolicy: null } });
    expect(resolveVitestPolicy({ ...declaration, vitestPolicy })).toBeNull();
  });
});
