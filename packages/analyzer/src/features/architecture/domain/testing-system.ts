import { packageFeatureRoot } from "#src/features/architecture/domain/package-layers.js";
import { matchesPathGlob } from "#src/features/architecture/domain/path-glob.js";
import type { RepositoryModel, RepositoryModelConfig } from "#src/features/architecture/domain/repository-model.js";

const object = (properties: Record<string, object>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const text = { type: "string", minLength: 1 };
const pathValue = { type: "string", minLength: 1 };
const stringList = { type: "array", uniqueItems: true, items: text };
const ownerRef = { type: "string", pattern: "^(repository|(?:application|package|technical):[a-z][a-z0-9-]*)$" };
const relativePath = { type: "string", minLength: 1, pattern: "^(?:\\.|[A-Za-z0-9_@.-][A-Za-z0-9_@./-]*)$" };
const nullableText = { anyOf: [text, { type: "null" }] };

const ownerSchema = object({ owner: ownerRef, sourceRoots: { type: "array", uniqueItems: true, items: relativePath },
  testRoot: relativePath, management: { enum: ["managed", "unmanaged", "no-executable"] },
  reason: nullableText });
ownerSchema.properties.sourceRootKinds = { type: "object", propertyNames: relativePath,
  additionalProperties: { enum: ["file", "directory"] } };
ownerSchema.properties.generatedSourceRoots = { type: "array", uniqueItems: true, items: relativePath };
ownerSchema.properties.sourceRootVariants = { type: "object", propertyNames: relativePath,
  additionalProperties: { type: "array", minItems: 1, uniqueItems: true, items: text } };
const commandSchema = object({ executable: text, args: { type: "array", items: text } });
const environmentVariableSchema = object({ classification: { enum: ["public", "private", "secret"] }, required: { type: "boolean" } });
const readinessSchema = object({ kind: { enum: ["command", "http", "tcp"] }, target: nullableText,
  command: { anyOf: [commandSchema, { type: "null" }] }, timeoutMs: { type: "integer", minimum: 1 }, intervalMs: { type: "integer", minimum: 1 } });
const lifecycleSchema = object({ start: { anyOf: [commandSchema, { type: "null" }] },
  readiness: { anyOf: [readinessSchema, { type: "null" }] }, cleanup: { anyOf: [commandSchema, { type: "null" }] } });
const participantSchema = object({ owner: { anyOf: [ownerRef, { type: "null" }] }, kind: { enum: ["real", "mock", "resource"] },
  resource: nullableText, deployment: { anyOf: [object({ id: nullableText, immutable: { type: "boolean" }, reason: nullableText }), { type: "null" }] },
  lifecycle: lifecycleSchema });
const variantSchema = object({ id: text, required: { type: "boolean" }, project: nullableText,
  platform: { enum: ["any", "linux", "macos", "windows"] }, shards: stringList });
const prerequisiteSchema = object({ argv: { type: "array", minItems: 1, items: text }, cwd: relativePath,
  timeoutMs: { type: "integer", minimum: 1 } });
const coverageSchema = object({ mode: { enum: ["none", "report", "enforce"] },
  metrics: { type: "array", uniqueItems: true, items: { enum: ["lines", "branches", "functions", "statements"] } },
  thresholds: { type: "object", propertyNames: { enum: ["lines", "branches", "functions", "statements"] }, additionalProperties: { type: "number", minimum: 0, maximum: 100 } },
  include: stringList, exclude: { type: "array", items: object({ path: pathValue, reason: text }) } });
const suiteSchema = object({ id: { type: "string", pattern: "^[a-z][a-z0-9-]*$" }, owner: ownerRef,
  kind: { enum: ["unit", "integration", "e2e"] }, runner: { enum: ["vitest", "node-test", "playwright", "external"] },
  runnerVersion: text, cwd: relativePath, config: nullableText,
  bridgeVersion: nullableText,
  command: { anyOf: [commandSchema, { type: "null" }] },
  retryPolicy: object({ retries: { type: "integer", minimum: 0 } }),
  requiredCapabilities: { type: "array", uniqueItems: true, items: { enum: ["inventory", "imports", "quality", "discovery", "results", "coverage"] } },
  files: object({ include: { type: "array", minItems: 1, items: text }, exclude: stringList }),
  timeoutMs: { type: "integer", minimum: 1 }, environment: { enum: ["node", "jsdom", "browser"] },
  participants: { type: "array", items: participantSchema }, variants: { type: "array", minItems: 1, items: variantSchema },
  prerequisites: { type: "array", items: prerequisiteSchema }, coverage: coverageSchema });
suiteSchema.properties.environmentVariables = {
  type: "object", propertyNames: { type: "string", pattern: "^[A-Z_][A-Z0-9_]*$" }, additionalProperties: environmentVariableSchema,
};
suiteSchema.properties.crossOwnerPlacement = { enum: ["repository", "suite-owner"] };
suiteSchema.required = suiteSchema.required.filter((field) => field !== "environmentVariables");
const gateSuiteSchema = object({ suite: text, variants: stringList });
const gateSchema = object({ id: { type: "string", pattern: "^[a-z][a-z0-9-]*$" },
  scopeOwners: { type: "array", minItems: 1, uniqueItems: true, items: ownerRef },
  requiredSuites: { type: "array", minItems: 1, items: gateSuiteSchema },
  requiredCapabilities: { type: "array", uniqueItems: true, items: { enum: ["inventory", "imports", "quality", "discovery", "results", "coverage"] } },
  policy: object({ allowSkip: { type: "boolean" }, allowFlaky: { type: "boolean" }, allowQuarantine: { type: "boolean" } }) });
const reviewSchema = object({ required: { type: "boolean" }, reviewer: nullableText, reviewedAt: { anyOf: [text, { type: "null" }] }, scope: nullableText });
const requirementSchema = {
  ...object({ id: { type: "string", pattern: "^[A-Z][A-Z0-9._-]*$" }, owner: ownerRef,
    description: text, critical: { type: "boolean" }, variants: stringList, review: reviewSchema }),
  allOf: [{ if: { properties: { critical: { const: true } }, required: ["critical"] },
    then: { properties: { variants: { type: "array", minItems: 1 } } } }],
};
const quarantineSchema = object({ suite: text, caseId: nullableText, variant: text, reason: text,
  maintainer: text, issue: text, expiresAt: { type: "string", format: "date-time" } });
const deviationSchema = object({ ruleId: { type: "string", pattern: "^[A-Z][A-Z0-9-]*-[0-9]{3}$" }, path: text,
  reason: text, maintainer: text, issue: text, expiresAt: { type: "string", format: "date-time" } });

/** Explicit v1 test architecture. It describes intent and never serves as run evidence. */
export const testingSystemConfigSchema = object({
  apiVersion: { const: "monoatlas.testing-system/v1" },
  convention: { const: "owner-mirror/v1" },
  owners: { type: "array", items: ownerSchema },
  suites: { type: "array", items: suiteSchema },
  gates: { type: "array", items: gateSchema },
  requirements: { type: "array", items: requirementSchema },
  quarantine: { type: "array", items: quarantineSchema },
  deviations: { type: "array", items: deviationSchema },
});

const SUPPORTED_RUNNERS: Record<TestingRunner, {languages: readonly string[]; capabilities: readonly TestingCapability[]}> = Object.freeze({
  vitest: { languages: ["javascript", "typescript"], capabilities: ["inventory", "imports", "quality", "discovery", "results", "coverage"] },
  "node-test": { languages: ["javascript", "typescript"], capabilities: ["inventory", "imports", "quality", "discovery", "results", "coverage"] },
  playwright: { languages: ["javascript", "typescript"], capabilities: ["inventory", "imports", "quality", "discovery", "results"] },
  external: { languages: [], capabilities: ["inventory", "discovery", "results"] },
});
const RUNNER_PROFILES: readonly TestingRunner[] = Object.freeze(["vitest", "node-test", "playwright", "external"]);
const SHARED_JS_QUALITY_RULES = Object.freeze(["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-018", "VITEST-019"]);
const VITEST_RULE_IDS = Object.freeze(["VITEST-001", "VITEST-002", "VITEST-003", "VITEST-005", "VITEST-006", "VITEST-007",
  "VITEST-008", "VITEST-009", "VITEST-010", "VITEST-011", "VITEST-012", "VITEST-013", "VITEST-016", "VITEST-018", "VITEST-019",
  "VITEST-020", "VITEST-021", "VITEST-022", "VITEST-023", "VITEST-024", "VITEST-025", "VITEST-026", "VITEST-027", "VITEST-028",
  "VITEST-029", "VITEST-030", "VITEST-031"]);
const TEST_RULE_IDS = Object.freeze(Array.from({ length: 30 }, (_, index) => `TEST-${String(index + 8).padStart(3, "0")}`));
const RUNNER_MATRIX: Readonly<Record<string, Readonly<Record<TestingRunner, TestingRuleRunnerStatus>>>> = Object.freeze(Object.fromEntries([...VITEST_RULE_IDS, ...TEST_RULE_IDS].map((ruleId) => {
  let supported: string[];
  if (SHARED_JS_QUALITY_RULES.includes(ruleId)) supported = ["vitest", "node-test", "playwright"];
  else if (ruleId === "VITEST-016") supported = ["vitest"];
  else if (ruleId.startsWith("VITEST-")) supported = ["vitest"];
  else if (["TEST-032", "TEST-033"].includes(ruleId)) supported = ["vitest", "node-test"];
  else if (ruleId === "TEST-035") supported = ["node-test", "playwright"];
  else if (ruleId === "TEST-036") supported = ["playwright"];
  else supported = [...RUNNER_PROFILES];
  return [ruleId, Object.freeze(Object.fromEntries(RUNNER_PROFILES.map((runner) => [runner,
    supported.includes(runner) ? "supported" : "not-applicable"]))) as Readonly<Record<TestingRunner, TestingRuleRunnerStatus>>];
})));
export const testingSystemCatalog = Object.freeze({
  version: 1, apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
  runnerVersions: Object.freeze({ vitest: ["4.1.12"], "node-test": ["24.22.1", "26.12.1"],
    playwright: ["1.64.1"] }),
  bridgeVersions: Object.freeze(["monoatlas.test-bridge/v1"]),
  capabilities: Object.freeze(["inventory", "imports", "quality", "discovery", "results", "coverage"] as const),
  runnerProfiles: RUNNER_PROFILES,
  ruleRunners: RUNNER_MATRIX,
  profiles: Object.freeze({
    "javascript/typescript": Object.freeze({ requiredSuffixes: ["unit.test", "integration.test", "e2e.test"], extensions: ["cjs", "cts", "js", "jsx", "mjs", "mts", "ts", "tsx"] }),
    python: Object.freeze({ discovery: "external-bridge", imports: "unavailable", quality: "unavailable", coverage: "unavailable" }),
    csharp: Object.freeze({ discovery: "external-bridge", imports: "unavailable", quality: "unavailable", coverage: "unavailable" }),
  }),
  ruleIds: Object.freeze({ mirror: "TEST-008", name: "TEST-009", owner: "TEST-010", subjectPlace: "TEST-011",
    directoryLevel: "TEST-012", scenarioHeader: Object.freeze(["TEST-013", "TEST-014", "TEST-015", "TEST-016", "TEST-017", "TEST-018", "TEST-019", "TEST-020", "TEST-021", "TEST-022", "TEST-023", "TEST-024"]),
    participantConsistency: "TEST-025", suiteAssigned: "TEST-026", suitesOverlap: "TEST-027",
    declaredDiscovered: "TEST-028", discoveredModeled: "TEST-029", activeCases: "TEST-030", skips: "TEST-031",
    coverageDenominator: "TEST-032", coverageThreshold: "TEST-033", requirementLinked: "TEST-034",
    nodePlaywrightAsyncAssertions: "TEST-035", playwrightBrowserOperations: "TEST-036", sourceRootExists: "TEST-037" }),
});

export class TestingSystemError extends TypeError {
  readonly issues: readonly TestingSystemIssue[];
  constructor(issues: readonly TestingSystemIssue[]) {
    super(`Invalid testing system:\n${issues.map(({ field, message }) => `- ${field}: ${message}`).join("\n")}`);
    this.name = "TestingSystemError";
    this.issues = issues;
  }
}

const inside = (parent: string, child: string) => parent === "." || parent === child || child.startsWith(`${parent}/`);
const normalizedPath = (value: unknown) => typeof value === "string" && value.length > 0 && !/[\\:*?{}\u005B\u005D]/.test(value) &&
  value.split("/").every((part) => part && part !== ".." && (part !== "." || value === "."));
const join = (...parts: string[]) => parts.filter((part) => part !== ".").join("/") || ".";
const issue = (issues: TestingSystemIssue[], field: string, code: string, message: string, relatedFields: readonly string[] = []) => issues.push({ field, code, message, relatedFields });
type OwnerRecord = OwnerEntry & { id: string; root: string };
interface OwnerInventory {
  workspaces: RepositoryModelConfig["workspaces"];
  applications: readonly OwnerRecord[];
  packages: readonly OwnerRecord[];
  technical: readonly OwnerRecord[];
}
type OwnerModel = OwnerInventory | RepositoryModelConfig;
interface OwnerEntry {
  sourceRoots?: readonly string[];
  language?: string;
  units?: readonly (string | {id: string; path: string})[];
  paths?: {source?: string; tests?: string};
  architecture?: object | null;
  testing?: object | null;
  contract?: { entries: Record<string, {source: string}> } | null;
}
interface TestingOwner {
  id: TestingOwnerReference;
  kind: ResolvedTestingOwner["ownerKind"];
  root: string;
  value: OwnerEntry | null;
}

function isOwnerList(entries: readonly OwnerRecord[] | Readonly<Record<string, OwnerEntry>>): entries is readonly OwnerRecord[] {
  return Array.isArray(entries);
}

function allOwners(model?: OwnerModel): TestingOwner[] {
  const owners: TestingOwner[] = [];
  if (model) {
    for (const kind of ["application", "package", "technical"] as const) {
      const entries = kind === "application" ? model.applications : kind === "package" ? model.packages : model.technical;
      if (!entries) continue;
      if (isOwnerList(entries)) {
        for (const entry of entries) {
          owners.push({ id: `${kind}:${entry.id}`, kind, root: entry.root, value: entry });
        }
      } else {
        for (const [id, entry] of Object.entries<OwnerEntry & { workspaceId: string }>(entries)) {
          owners.push({ id: `${kind}:${id}`, kind, root: model.workspaces[entry.workspaceId]?.root ?? ".", value: entry });
        }
      }
    }
  }
  owners.push({ id: "repository", kind: "repository", root: ".", value: null });
  return owners;
}

function ownerFor(model: OwnerModel | undefined, ref: string) {
  return allOwners(model).find(({ id }) => id === ref) ?? null;
}

function supportsRunnerVersion(runner: Exclude<TestingRunner, "external">, version: string) {
  const supported = testingSystemCatalog.runnerVersions[runner] ?? [];
  if (runner !== "node-test") return supported.includes(version);
  const [major, minor, patch] = version.split(".").map(Number);
  return supported.some((minimum) => {
    const [minimumMajor, minimumMinor, minimumPatch] = minimum.split(".").map(Number);
    return major === minimumMajor && (minor > minimumMinor || minor === minimumMinor && patch >= minimumPatch);
  });
}

/** Semantic validation after schema validation. References always use the repository model's owner identities. */
export function validateTestingSystemConfig(value: TestingSystemDeclaration, model?: RepositoryModel | RepositoryModelConfig): TestingSystemIssue[] {
  const issues: TestingSystemIssue[] = [];
  if (!value || value.apiVersion !== "monoatlas.testing-system/v1" || value.convention !== "owner-mirror/v1") {
    issue(issues, "testingSystem", "unsupported-version", "Declare monoatlas.testing-system/v1 with the owner-mirror/v1 convention.");
    return issues;
  }
  if (![value.owners, value.suites, value.gates, value.requirements, value.quarantine, value.deviations].every(Array.isArray)) return issues;
  const owners = new Map<string, number>();
  for (const [index, entry] of value.owners.entries()) {
    const field = `testingSystem.owners.${index}`;
    if (!entry || typeof entry.owner !== "string") continue;
    if (owners.has(entry.owner)) issue(issues, `${field}.owner`, "duplicate-owner", `Testing owner ${entry.owner} is declared more than once.`, [`testingSystem.owners.${owners.get(entry.owner)}.owner`]);
    else owners.set(entry.owner, index);
    const resolved = model ? ownerFor(model, entry.owner) : null;
    if (model && !resolved) issue(issues, `${field}.owner`, "unknown-owner", `Unknown repository owner ${entry.owner}.`);
    if (entry.management === "unmanaged" && !entry.reason) issue(issues, `${field}.reason`, "reason-required", "An unmanaged testing owner needs a reason.");
    if (entry.management === "no-executable" && !entry.reason) issue(issues, `${field}.reason`, "reason-required", "An owner with no executable tests needs a reason.");
    for (const [rootIndex, root] of (entry.sourceRoots ?? []).entries()) {
      if (!normalizedPath(root)) issue(issues, `${field}.sourceRoots.${rootIndex}`, "invalid-path", "Source roots must be normalized owner-relative paths.");
      if (["integration", "e2e", "fixtures", "support"].includes(root)) issue(issues, `${field}.sourceRoots.${rootIndex}`, "reserved-root", `${root} is reserved beneath the test root; place production code beneath an explicit source root such as src/${root}.`);
    }
    const declaredSourceRoots = new Set(entry.sourceRoots ?? []);
    for (const sourceRoot of Object.keys(entry.sourceRootKinds ?? {})) if (!declaredSourceRoots.has(sourceRoot)) {
      issue(issues, `${field}.sourceRootKinds.${sourceRoot}`, "undeclared-source-root", `Declare ${sourceRoot} in sourceRoots before assigning its expected kind.`);
    }
    for (const [rootIndex, sourceRoot] of (entry.generatedSourceRoots ?? []).entries()) if (!declaredSourceRoots.has(sourceRoot)) {
      issue(issues, `${field}.generatedSourceRoots.${rootIndex}`, "undeclared-source-root", `Declare ${sourceRoot} in sourceRoots before marking it generated.`);
    }
    for (const sourceRoot of Object.keys(entry.sourceRootVariants ?? {})) if (!declaredSourceRoots.has(sourceRoot)) {
      issue(issues, `${field}.sourceRootVariants.${sourceRoot}`, "undeclared-source-root", `Declare ${sourceRoot} in sourceRoots before assigning variants.`);
    }
    if (!normalizedPath(entry.testRoot)) issue(issues, `${field}.testRoot`, "invalid-path", "Test root must be a normalized owner-relative path.");
    for (let rootIndex = 0; rootIndex < (entry.sourceRoots ?? []).length; rootIndex += 1) {
      const root = entry.sourceRoots[rootIndex];
      if (root !== "." && (root.toLocaleLowerCase("en-US") === entry.testRoot?.toLocaleLowerCase("en-US") ||
          inside(root.toLocaleLowerCase("en-US"), entry.testRoot?.toLocaleLowerCase("en-US") ?? "") ||
          inside(entry.testRoot?.toLocaleLowerCase("en-US") ?? "", root.toLocaleLowerCase("en-US")))) {
        issue(issues, `${field}.testRoot`, "source-test-overlap", `Test root ${entry.testRoot} overlaps source root ${root}.`);
      }
      for (const other of (entry.sourceRoots ?? []).slice(rootIndex + 1)) {
        if (root.toLocaleLowerCase("en-US") === other.toLocaleLowerCase("en-US")) issue(issues, `${field}.sourceRoots.${rootIndex}`, "case-collision", `Source roots ${root} and ${other} collide when paths are compared without case.`);
        else if (inside(root, other) || inside(other, root)) issue(issues, `${field}.sourceRoots.${rootIndex}`, "source-root-overlap", `Source roots ${root} and ${other} overlap.`);
      }
    }
    if (resolved && resolved.kind === "repository" && entry.testRoot !== "tests") issue(issues, `${field}.testRoot`, "repository-test-root", "The repository owner uses the root tests directory.");
    if (resolved?.kind === "technical" && !resolved.value?.language) issue(issues, `${field}.owner`, "technical-language-required", "A technical owner must declare its language in the repository model.");
  }
  if (model) for (const expected of allOwners(model).filter(({ id }) => id !== "repository")) if (!owners.has(expected.id)) {
    issue(issues, "testingSystem.owners", "owner-not-declared", `Add an explicit testing owner declaration for ${expected.id}.`);
  }
  const suites = new Map<string, number>();
  for (const [index, suite] of value.suites.entries()) {
    const field = `testingSystem.suites.${index}`;
    if (!suite || typeof suite.id !== "string") continue;
    if (suites.has(suite.id)) issue(issues, `${field}.id`, "duplicate-suite", `Suite ${suite.id} is declared more than once.`, [`testingSystem.suites.${suites.get(suite.id)}.id`]);
    else suites.set(suite.id, index);
    if (!owners.has(suite.owner)) issue(issues, `${field}.owner`, "undeclared-owner", `Suite ${suite.id} must refer to a declared testing owner.`);
    if (suite.crossOwnerPlacement === "suite-owner") {
      const host = model ? ownerFor(model, suite.owner) : null;
      if (!["integration", "e2e"].includes(suite.kind) || suite.owner === "repository" || host?.root === "." ||
          !normalizedPath(suite.cwd) || host?.root && !inside(host.root, suite.cwd)) {
        issue(issues, `${field}.crossOwnerPlacement`, "invalid-cross-owner-host", "Place cross-owner scenarios with the suite owner only for integration or e2e suites running within a non-root owner workspace.");
      }
    }
    if (suite.runner === "external" && !/^[A-Za-z0-9_.@+-]+\/[0-9A-Za-z.+-]+$/.test(suite.runnerVersion)) {
      issue(issues, `${field}.runnerVersion`, "exact-runner-version-required", "External suites need an exact executable version such as pytest/9.0.2 or dotnet/8.0.11.");
    } else if (suite.runner !== "external" && !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(suite.runnerVersion)) {
      issue(issues, `${field}.runnerVersion`, "exact-runner-version-required", "Managed runner suites must pin one exact semantic version without a range or tag.");
    } else if (suite.runner !== "external" && !supportsRunnerVersion(suite.runner, suite.runnerVersion)) {
      const requirement = suite.runner === "node-test" ? "Supported Node.js lines start at" : `Supported exact ${suite.runner} versions`;
      issue(issues, `${field}.runnerVersion`, "unsupported-runner-version", `${requirement}: ${(testingSystemCatalog.runnerVersions[suite.runner] ?? []).join(", ") || "none"}. Pin an exact supported version.`);
    }
    if (suite.runner === "external" && !suite.command) issue(issues, `${field}.command`, "external-command-required", "External suites need an explicit executable and argv command.");
    if (suite.runner !== "external" && suite.command !== null) issue(issues, `${field}.command`, "native-command-not-supported", "Native runner adapters use their versioned CLI protocol; set command to null or declare an external bridge for a custom command.");
    if (suite.runner === "node-test" && suite.config !== null) issue(issues, `${field}.config`, "node-config-not-supported", "The native Node profile uses explicit suite selectors and built-in loaders; set config to null or use an external bridge for a custom configuration.");
    if (suite.runner === "external" && !testingSystemCatalog.bridgeVersions.includes(suite.bridgeVersion ?? "")) issue(issues, `${field}.bridgeVersion`, "unsupported-bridge-version", `Choose a supported bridge protocol: ${testingSystemCatalog.bridgeVersions.join(", ")}.`);
    if (suite.runner !== "external" && suite.bridgeVersion !== null) issue(issues, `${field}.bridgeVersion`, "inactive-bridge", "Native runner suites must set bridgeVersion to null.");
    if (suite.runner === "playwright" && suite.environment !== "browser") issue(issues, `${field}.environment`, "runner-environment", "Playwright suites require the browser environment.");
    if (suite.coverage?.mode === "enforce") {
      for (const metric of suite.coverage.metrics ?? []) if (!Number.isFinite(suite.coverage.thresholds?.[metric])) {
        issue(issues, `${field}.coverage.thresholds.${metric}`, "coverage-threshold-required", `Coverage enforcement requires a ${metric} threshold.`);
      }
    }
    for (const [participantIndex, participant] of (suite.participants ?? []).entries()) {
      const participantField = `${field}.participants.${participantIndex}`;
      if (participant.kind === "resource" && (!participant.resource || participant.owner !== null)) issue(issues, participantField, "resource-identity-required", "A resource participant needs a resource ID and does not create an application owner.");
      if (participant.kind !== "resource" && (!participant.owner || !owners.has(participant.owner))) issue(issues, `${participantField}.owner`, "undeclared-participant", `Real or mock participant ${participant.owner} must refer to a declared owner.`);
      if (participant.deployment && !participant.deployment.immutable && (!participant.deployment.id || !participant.deployment.reason)) issue(issues, `${participantField}.deployment`, "deployment-limitation-required", "A mutable or unidentified deployment needs an ID and a limitation reason.");
      if (participant.lifecycle?.start && (!participant.lifecycle.readiness || !participant.lifecycle.cleanup)) issue(issues, `${participantField}.lifecycle`, "lifecycle-incomplete", "A started participant needs explicit readiness and cleanup commands.");
      const readiness = participant.lifecycle?.readiness;
      if (readiness?.kind === "command" && (!readiness.command || readiness.target !== null)) issue(issues, `${participantField}.lifecycle.readiness`, "command-readiness-required", "Command readiness needs an explicit argv command and a null target.");
      if (readiness && readiness.kind !== "command" && (!readiness.target || readiness.command !== null)) issue(issues, `${participantField}.lifecycle.readiness`, "endpoint-readiness-required", "HTTP/TCP readiness needs a target URL or host:port and no command.");
    }
  }
  for (const [index, entry] of value.owners.entries()) {
    if (entry.management === "managed" && entry.sourceRoots.length && !value.suites.some(({ owner }) => owner === entry.owner)) {
      issue(issues, `testingSystem.owners.${index}`, "suite-not-declared", `Managed owner ${entry.owner} has production source roots but no primary test suite.`);
    }
    const availableVariants = new Set(value.suites.filter(({ owner }) => owner === entry.owner)
      .flatMap(({ variants }) => variants.map(({ id }) => id)));
    for (const [sourceRoot, variants] of Object.entries(entry.sourceRootVariants ?? {})) for (const variant of variants) {
      if (!availableVariants.has(variant)) issue(issues, `testingSystem.owners.${index}.sourceRootVariants.${sourceRoot}`,
        "unknown-variant", `Source root ${sourceRoot} references undeclared owner variant ${variant}.`);
    }
    if (entry.management === "no-executable" && value.suites.some(({ owner }) => owner === entry.owner)) {
      issue(issues, `testingSystem.owners.${index}`, "suite-not-applicable", `Owner ${entry.owner} declares no executable tests and cannot own a runner suite.`);
    }
  }
  for (let index = 0; index < value.owners.length; index += 1) for (const other of value.owners.slice(index + 1)) {
    const left = value.owners[index];
    const leftRoot = ownerFor(model, left.owner)?.root ?? ".";
    const otherRoot = ownerFor(model, other.owner)?.root ?? ".";
    const resolvedLeft = join(leftRoot, left.testRoot).toLocaleLowerCase("en-US");
    const resolvedOther = join(otherRoot, other.testRoot).toLocaleLowerCase("en-US");
    if (resolvedLeft === resolvedOther) {
      issue(issues, `testingSystem.owners.${index}.testRoot`, "test-root-collision", `Owners ${left.owner} and ${other.owner} resolve to colliding test roots ${resolvedLeft} and ${resolvedOther}.`);
    }
  }
  for (const [index, gate] of value.gates.entries()) for (const [suiteIndex, required] of (gate.requiredSuites ?? []).entries()) {
    if (!suites.has(required.suite)) issue(issues, `testingSystem.gates.${index}.requiredSuites.${suiteIndex}.suite`, "unknown-suite", `Unknown required suite ${required.suite}.`);
    else {
      const suite = value.suites[suites.get(required.suite)!];
      if (!gate.scopeOwners.includes(suite.owner)) issue(issues, `testingSystem.gates.${index}.requiredSuites.${suiteIndex}`, "suite-outside-gate-scope", `Suite ${suite.id} owner ${suite.owner} is absent from gate scopeOwners.`);
      for (const variant of required.variants ?? []) if (!suite.variants.some(({ id }) => id === variant)) {
        issue(issues, `testingSystem.gates.${index}.requiredSuites.${suiteIndex}.variants`, "unknown-variant", `Suite ${required.suite} has no variant ${variant}.`);
      }
    }
  }
  for (const [index, gate] of value.gates.entries()) for (const owner of gate.scopeOwners ?? []) if (!owners.has(owner)) {
    issue(issues, `testingSystem.gates.${index}.scopeOwners`, "unknown-gate-owner", `Gate ${gate.id} must name an explicitly declared owner scope: ${owner}.`);
  }
  for (const [index, gate] of value.gates.entries()) for (const required of gate.requiredSuites ?? []) if (suites.has(required.suite)) {
    const suite = value.suites[suites.get(required.suite)!];
    for (const capability of gate.requiredCapabilities ?? []) if (!suite.requiredCapabilities.includes(capability)) {
      issue(issues, `testingSystem.gates.${index}.requiredCapabilities`, "capability-not-required-by-suite", `Suite ${required.suite} does not declare required capability ${capability}.`);
    }
  }
  const requirements = new Map<string, number>();
  for (const [index, requirement] of value.requirements.entries()) {
    if (requirements.has(requirement.id)) issue(issues, `testingSystem.requirements.${index}.id`, "duplicate-requirement", `Requirement ${requirement.id} is declared more than once.`);
    requirements.set(requirement.id, index);
    if (!owners.has(requirement.owner)) issue(issues, `testingSystem.requirements.${index}.owner`, "undeclared-owner", `Requirement ${requirement.id} must refer to a declared testing owner.`);
    if (requirement.critical && requirement.variants.length === 0) issue(issues, `testingSystem.requirements.${index}.variants`, "critical-variants-required", `Critical requirement ${requirement.id} must declare at least one required execution variant.`);
    if (requirement.critical && !requirement.review.required) issue(issues, `testingSystem.requirements.${index}.review.required`, "critical-review-required", `Critical requirement ${requirement.id} must require a scoped behavior review.`);
    if (requirement.critical && !value.gates.some((gate) => gate.scopeOwners.includes(requirement.owner))) issue(issues, `testingSystem.requirements.${index}.owner`, "critical-requirement-no-gate", `Add a gate whose scope includes critical requirement owner ${requirement.owner}.`);
    if (requirement.review?.reviewedAt && (!requirement.review.reviewer || !requirement.review.scope)) issue(issues, `testingSystem.requirements.${index}.review`, "review-record-incomplete", `Requirement ${requirement.id} review needs a reviewer and a scope.`);
    if (requirement.review?.reviewedAt && (Number.isNaN(Date.parse(requirement.review.reviewedAt)) || !/Z$/.test(requirement.review.reviewedAt))) issue(issues, `testingSystem.requirements.${index}.review.reviewedAt`, "utc-review-time-required", "A recorded review timestamp must be valid UTC and end in Z.");
  }
  const quarantines = new Set<string>();
  for (const [index, item] of value.quarantine.entries()) {
    const field = `testingSystem.quarantine.${index}`;
    if (!suites.has(item.suite)) issue(issues, `${field}.suite`, "unknown-suite", `Unknown quarantined suite ${item.suite}.`);
    const key = JSON.stringify([item.suite, item.caseId, item.variant]);
    if (quarantines.has(key)) issue(issues, field, "duplicate-quarantine", "A suite/case/variant may have only one quarantine record.");
    quarantines.add(key);
    if (Number.isNaN(Date.parse(item.expiresAt)) || !/Z$/.test(item.expiresAt)) issue(issues, `${field}.expiresAt`, "utc-expiry-required", "Quarantine expiry must be a valid UTC timestamp ending in Z.");
  }
  for (const [index, deviation] of value.deviations.entries()) if (Number.isNaN(Date.parse(deviation.expiresAt)) || !/Z$/.test(deviation.expiresAt)) {
    issue(issues, `testingSystem.deviations.${index}.expiresAt`, "utc-expiry-required", "Tracked deviations must expire at a valid UTC timestamp ending in Z.");
  }
  return issues;
}

/** Build an explicit seed draft from known ownership. Test suites and requirements stay caller-owned. */
export function proposeTestingSystem(model: OwnerInventory, { sourceRootsByOwner = {}, suites = [], gates = [], requirements = [], quarantine = [], deviations = [] }: {
  readonly sourceRootsByOwner?: Readonly<Record<string, readonly string[]>>;
  readonly suites?: readonly TestingSuiteDeclaration[];
  readonly gates?: readonly TestingSystemGate[];
  readonly requirements?: readonly TestingRequirement[];
  readonly quarantine?: readonly TestingQuarantine[];
  readonly deviations?: readonly TestingDeviation[];
} = {}): TestingSystemDeclaration {
  if (!model || !Array.isArray(model.applications) && !model.applications || !Array.isArray(model.packages) && !model.packages) {
    throw new TypeError("Testing system proposals require repository owner declarations.");
  }
  const declarations = allOwners(model).filter((resolved) => resolved.kind !== "repository" ||
    (sourceRootsByOwner[resolved.id] ?? resolved.value?.sourceRoots ?? []).length > 0).map((resolved): TestingOwnerDeclaration => {
    const configured = sourceRootsByOwner[resolved.id] ?? resolved.value?.sourceRoots ?? null;
    let sourceRoots = configured ? [...configured] : [];
    if (!configured && resolved.kind === "application") {
      const sourcePath = resolved.value?.paths?.source ?? (resolved.value?.architecture as {directories?: {source?: string}} | undefined)?.directories?.source ?? null;
      if (sourcePath) sourceRoots = [inside(resolved.root, sourcePath) ?
        sourcePath.slice(resolved.root === "." ? 0 : resolved.root.length + 1) : sourcePath];
    }
    if (!configured && resolved.kind === "package") {
      const entrySources = Object.values(resolved.value?.contract?.entries ?? {}).map(({ source }) => source).filter(Boolean);
      sourceRoots = [...new Set(entrySources.map((source) => {
        const normalized = source.replaceAll("\\", "/");
        const directory = normalized.includes("/") ? normalized.slice(0, normalized.lastIndexOf("/")) : ".";
        return directory || ".";
      }))];
      if (!sourceRoots.length) sourceRoots = ["src"];
    }
    const testRootPath = resolved.value?.paths?.tests ?? (resolved.value?.testing as {tests?: string} | undefined)?.tests ?? "tests";
    const testRoot = inside(resolved.root, testRootPath)
      ? testRootPath.slice(resolved.root === "." ? 0 : resolved.root.length + 1) : testRootPath;
    const knownSources = sourceRoots.length > 0;
    return { owner: resolved.id, sourceRoots, testRoot,
      management: knownSources ? "managed" : "unmanaged",
      reason: knownSources ? null : "Source roots require an explicit owner-specific declaration before test checks can be enabled." };
  });
  return { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1", owners: declarations,
    suites: structuredClone(suites), gates: structuredClone(gates), requirements: structuredClone(requirements),
    quarantine: structuredClone(quarantine), deviations: structuredClone(deviations) };
}

/** Resolve explicit testing declarations against the one repository owner model. */
export function resolveTestingSystem(model: RepositoryModel, declaration: TestingSystemDeclaration): TestingSystemModel {
  if (model?.apiVersion !== "monoatlas.repository-model/v1") throw new TestingSystemError([{ field: "model.apiVersion", code: "unsupported-version", relatedFields: [], message: "Expected monoatlas.repository-model/v1." }]);
  const issues = validateTestingSystemConfig(declaration, model);
  if (issues.length) throw new TestingSystemError(issues);
  const resolvedOwners = declaration.owners.map((entry) => {
    const resolved = ownerFor(model, entry.owner)!;
    const pkg = resolved.kind === "package" ? model.packages.find(({ id }) => entry.owner === `package:${id}`) : undefined;
    const parent = pkg?.policy.enabled ? packageFeatureRoot(pkg.policy.layers) : null;
    const packageUnits = parent ? Object.keys(pkg?.policy.features ?? {}).map((id) => ({
      id, path: join(resolved.root, `${parent}/${id}`),
    })) : [];
    const units = resolved.value?.units ?? packageUnits;
    return { ...structuredClone(entry), root: resolved.root,
      sourceRoots: entry.sourceRoots.map((sourceRoot) => join(resolved.root, sourceRoot)),
      testRoot: join(resolved.root, entry.testRoot), ownerKind: resolved.kind,
      units: units.map((unit) => typeof unit === "string" ? unit : unit.id),
      unitPaths: Object.fromEntries(units.filter((unit) => typeof unit !== "string")
        .map((unit) => [unit.id, unit.path === resolved.root ? "." : unit.path.slice(resolved.root === "." ? 0 : resolved.root.length + 1)])) };
  });
  const ownerMap = new Map(resolvedOwners.map((entry) => [entry.owner, entry]));
  const suites = declaration.suites.map((suite) => ({ ...structuredClone(suite), ownerRoot: ownerMap.get(suite.owner)?.root ?? null }));
  return { apiVersion: declaration.apiVersion, convention: declaration.convention, owners: resolvedOwners, suites,
    gates: structuredClone(declaration.gates), requirements: structuredClone(declaration.requirements), quarantine: structuredClone(declaration.quarantine),
    deviations: structuredClone(declaration.deviations) };
}

/** Resolve an observed path to its deepest declared owner; an explicit suite breaks equal-root ties. */
export function resolveTestingFileOwner(system: TestingSystemModel, path: string, { suiteId = null, preferredOwner = null }: {
  readonly suiteId?: string | null; readonly preferredOwner?: TestingOwnerReference | null;
} = {}): { readonly status: "resolved" | "ambiguous" | "unmanaged" | "unknown"; readonly owner: TestingOwnerReference | null; readonly candidates: readonly TestingOwnerReference[]; readonly source?: "suite" | "explicit" | "path"; readonly reason?: string } {
  if (!system || system.apiVersion !== "monoatlas.testing-system/v1") throw new TestingSystemError([{ field: "apiVersion", code: "unsupported-version", relatedFields: [], message: "Expected a resolved monoatlas.testing-system/v1." }]);
  if (!normalizedPath(path)) throw new TypeError("Test path must be normalized and repository-relative.");
  const selectedSuite = suiteId ? system.suites.find(({ id }) => id === suiteId) : null;
  if (suiteId && !selectedSuite) return { status: "unknown", owner: null, candidates: [], reason: `Unknown suite ${suiteId}.` };
  const candidates = system.owners.filter(({ root }) => inside(root, path));
  const longest = Math.max(-1, ...candidates.map(({ root }) => root === "." ? 0 : root.length));
  const deepest = candidates.filter(({ root }) => (root === "." ? 0 : root.length) === longest);
  if (deepest.length === 1) return { status: "resolved", owner: deepest[0].owner, candidates: [deepest[0].owner], source: "path" };
  if (selectedSuite && deepest.some(({ owner }) => owner === selectedSuite.owner)) {
    return { status: "resolved", owner: selectedSuite.owner, candidates: deepest.map(({ owner }) => owner), source: "suite" };
  }
  if (preferredOwner && deepest.some(({ owner }) => owner === preferredOwner)) return { status: "resolved", owner: preferredOwner, candidates: deepest.map(({ owner }) => owner), source: "explicit" };
  return { status: deepest.length ? "ambiguous" : "unmanaged", owner: null, candidates: deepest.map(({ owner }) => owner), source: "path" };
}

/** Infer the required location from the physical owner, subjects, and assigned suite. */
export function inspectTestFile(system: TestingSystemModel, { path, owner: declaredOwner = null, level, targets = [], responsibility = null, suiteId = null }: {
  readonly path: string; readonly owner?: TestingOwnerReference | null; readonly level?: TestingLevel | null;
  readonly targets?: readonly TestingScenarioTarget[]; readonly responsibility?: string | null; readonly suiteId?: string | null;
}): { readonly owner: TestingOwnerReference | null; readonly role: string; readonly level: TestingLevel | null;
  readonly targets: readonly TestingScenarioTarget[]; readonly expectedPath: string | null; readonly location: Readonly<Record<string, unknown>>; readonly suiteId: string | null } {
  if (!system || system.apiVersion !== "monoatlas.testing-system/v1") throw new TestingSystemError([{ field: "apiVersion", code: "unsupported-version", relatedFields: [], message: "Expected a resolved monoatlas.testing-system/v1." }]);
  if (!normalizedPath(path)) throw new TypeError("Test path must be normalized and repository-relative.");
  const ownership = resolveTestingFileOwner(system, path, { suiteId, preferredOwner: declaredOwner });
  const physicalOwner = declaredOwner ?? ownership.owner;
  const owner = system.owners.find((entry) => entry.owner === physicalOwner) ?? null;
  if (!owner) return { owner: null, role: "unowned", level: level ?? null, targets, expectedPath: null, location: { status: "unknown", reason: "Physical test owner is unresolved." }, suiteId };
  const uniqueTargets = [...new Map(targets.map((target) => [JSON.stringify(target), target])).values()];
  const repositoryOwner = system.owners.find((entry) => entry.owner === "repository");
  const targetOwnerIds = [...new Set(uniqueTargets.map(({ owner: target }) => target))];
  const targetOwner = targetOwnerIds.length === 1 ? system.owners.find(({ owner: target }) => target === targetOwnerIds[0]) : null;
  const pathForTarget = (target: TestingScenarioTarget, targetOwner: ResolvedTestingOwner) => {
    const targetResponsibility = target.responsibility ?? targetOwner.unitPaths?.[target.unit!] ?? null;
    if (targetResponsibility) return join(targetOwner.testRoot, targetResponsibility);
    if (level === "e2e" || level === "integration") return join(targetOwner.testRoot, level === "e2e" ? "e2e" : "integration");
    return targetOwner.testRoot;
  };
  let expectedPath = null;
  let hostSuiteId = null;
  if (targetOwnerIds.length > 1) {
    const matchingSuites = ownership.owner === physicalOwner ? system.suites.filter((suite) =>
      suite.owner === physicalOwner && suite.files.include.some((pattern) => matchesPathGlob(path, pattern)) &&
      !suite.files.exclude.some((pattern) => matchesPathGlob(path, pattern))) : [];
    const suite = matchingSuites.length === 1 ? matchingSuites[0] : null;
    if (suite?.crossOwnerPlacement === "suite-owner" && suite.kind === level && (!suiteId || suiteId === suite.id)) hostSuiteId = suite.id;
    const testRoot = hostSuiteId ? owner.testRoot : repositoryOwner?.testRoot ?? "tests";
    expectedPath = join(testRoot, level === "e2e" ? "e2e" : "integration");
  } else if (targetOwner && targetOwner.owner !== physicalOwner) {
    expectedPath = pathForTarget(uniqueTargets[0], targetOwner);
  } else if (uniqueTargets.length > 1 && targetOwner?.owner === physicalOwner) {
    expectedPath = join(owner.testRoot, level === "e2e" ? "e2e" : "integration");
  } else if (uniqueTargets.length === 1 && uniqueTargets[0].owner === physicalOwner && (responsibility || uniqueTargets[0].responsibility || owner.unitPaths?.[uniqueTargets[0].unit!])) {
    expectedPath = join(owner.testRoot, responsibility ?? uniqueTargets[0].responsibility ?? owner.unitPaths[uniqueTargets[0].unit!]);
  } else if (level === "e2e" || level === "integration") {
    expectedPath = join(owner.testRoot, level === "e2e" ? "e2e" : "integration");
  } else if (uniqueTargets.length === 1 && uniqueTargets[0].owner === physicalOwner) {
    const targetResponsibility = uniqueTargets[0].responsibility ?? responsibility;
    if (targetResponsibility) expectedPath = join(owner.testRoot, targetResponsibility);
    else expectedPath = owner.testRoot;
  }
  const expectedOwner = uniqueTargets.length === 1 && targetOwner && uniqueTargets[0].owner !== physicalOwner ? targetOwner : owner;
  const insideTestRoot = inside(expectedOwner.testRoot, path);
  const inReservedCategory = ["integration", "e2e"].some((category) => inside(join(expectedOwner.testRoot, category), path));
  const expectedCategory = level === "e2e" ? "e2e" : level === "integration" ? "integration" : null;
  const categoryMatches = !inReservedCategory || expectedCategory === path.slice(expectedOwner.testRoot.length + 1).split("/")[0];
  const status = !uniqueTargets.length ? "unknown-subject" : !insideTestRoot ? "outside-test-root" : !categoryMatches ? "category-level-mismatch" :
    expectedPath === null ? "unknown-subject" : expectedPath === path || inside(expectedPath, path) ? "matched" : "misplaced";
  const ownershipMatches = ownership.status !== "resolved" || ownership.owner === physicalOwner;
  return { owner: physicalOwner, role: "test", level: level ?? null, targets: uniqueTargets, expectedPath,
    location: { status: ownershipMatches ? status : "owner-mismatch", insideTestRoot, categoryMatches,
      ownership: { ...ownership, declaredOwner }, ...(hostSuiteId ? { hostSuiteId } : {}) }, suiteId };
}

/** Public capability catalog; unsupported checks remain unavailable to consumers. */
export function getTestingCapabilities(runner: TestingRunner, language: string): {
  readonly runner: TestingRunner; readonly language: string; readonly capabilities: readonly TestingCapability[]; readonly unavailable: readonly TestingCapability[];
} {
  const definition = SUPPORTED_RUNNERS[runner];
  if (!definition) return { runner, language, capabilities: [], unavailable: ["inventory", "discovery", "results"] };
  const supported = runner === "external" || definition.languages.includes(language);
  const capabilities: TestingCapability[] = supported ? [...definition.capabilities] : ["inventory"];
  const unavailable = testingSystemCatalog.capabilities.filter((item) => !capabilities.includes(item));
  return { runner, language, capabilities, unavailable };
}

const HEADER_RULES = Object.freeze({
  present: "TEST-013", single: "TEST-014", position: "TEST-015", syntax: "TEST-016",
  scenarioId: "TEST-017", targets: "TEST-018", description: "TEST-019", flow: "TEST-020",
  expectation: "TEST-021", targetResolves: "TEST-022", requirementResolves: "TEST-023", scenarioIdUnique: "TEST-024",
});
const languageOf = (file: TestingFileFacts) => (file.language ?? "").toLowerCase();
const scenarioFacts = (file: TestingFileFacts) => file.scenario?.facts ?? file.scenarioFacts ?? null;
const declared = (facts: TestingHeaderFacts | null, name: string) => facts?.declared?.[name] === true;
const finding = (ruleId: string, status: TestingFinding["status"], file: { path: string }, observed: unknown, expected: unknown, reason?: string): TestingFinding => ({ ruleId, status,
  ...(file ? { file: file.path } : {}), observed, expected, ...(reason ? { reason } : {}) });
const levelFromFilename = (filename: string) => filename.match(/\.(unit|integration|e2e)\.test\.(?:cjs|cts|js|jsx|mjs|mts|ts|tsx)$/)?.[1] as TestingLevel | undefined ?? null;
const isTestRole = (file: TestingFileFacts) => ["test", "executable-test", "test-candidate"].includes(file.role) || file.executable === true;
const nonTestScenarioRoles = new Set(["fixture", "generated", "vendor", "support", "output", "snapshot", "setup", "setup-config", "production"]);
function testNameStatus(file: TestingFileFacts): Pick<TestingFinding, "status" | "expected" | "observed"> {
  const name = file.path.split("/").at(-1)!;
  const language = languageOf(file);
  if (["javascript", "typescript", "js", "ts", "jsx", "tsx", "mjs", "mts", "cjs", "cts"].includes(language)) {
    const valid = Boolean(levelFromFilename(file.path)) && (!file.level || file.level === levelFromFilename(file.path));
    return { status: valid ? "passed" : "violation", observed: name,
      expected: "<scenario>.<unit|integration|e2e>.test.<js|ts extension>" };
  }
  if (["python", "py"].includes(language)) {
    const valid = /^test_[A-Za-z0-9_]+\.py$/.test(name) || /^[A-Za-z0-9_]+_test\.py$/.test(name);
    return { status: valid ? "passed" : "violation", observed: name, expected: "test_<scenario>.py or <scenario>_test.py" };
  }
  if (["csharp", "c#", "cs"].includes(language)) {
    const valid = /^[A-Za-z0-9_.-]+Tests?\.cs$/.test(name);
    return { status: valid ? "passed" : "violation", observed: name, expected: "<scenario>Test.cs or <scenario>Tests.cs" };
  }
  return { status: "unknown", observed: { language: file.language ?? null, name }, expected: "a supported language-specific test naming profile" };
}

/** Evaluate independent repository-test obligations from classified files and parser facts. */
export function evaluateTestingSystemFile(system: TestingSystemModel, file: TestingFileFacts, { allFiles = [file] }: { allFiles?: readonly TestingFileFacts[] } = {}): TestingFinding[] {
  if (!system || system.apiVersion !== "monoatlas.testing-system/v1") throw new TestingSystemError([{ field: "apiVersion", code: "unsupported-version", relatedFields: [], message: "Expected a resolved monoatlas.testing-system/v1." }]);
  const findings: TestingFinding[] = [];
  if (!isTestRole(file)) return findings;
  const namedLevel = levelFromFilename(file.path);
  const level = file.level ?? namedLevel;
  const naming = testNameStatus(file);
  findings.push(finding("TEST-009", naming.status, file, naming.observed, naming.expected));
  const owner = system.owners.find((entry) => entry.owner === file.owner);
  findings.push(finding("TEST-010", owner ? "passed" : file.ownerStatus === "unavailable" ? "unknown" : "violation", file,
    file.owner ?? null, "declared physical owner"));
  const location = owner ? inspectTestFile(system, { path: file.path, owner: file.owner, level,
    targets: file.targets ?? [], responsibility: file.responsibility ?? null, suiteId: file.suiteId ?? null }) : null;
  findings.push(finding("TEST-011", !location || location.location.status === "unknown-subject" ? "unknown" :
    location.location.status === "matched" ? "passed" : "violation", file,
  location?.location.status ?? "unknown", location?.expectedPath ?? "resolved subject and expected owner path"));
  const relativeToTestRoot = owner && inside(owner.testRoot, file.path) ? file.path.slice(owner.testRoot.length).replace(/^\//, "") : null;
  const category = relativeToTestRoot?.split("/")[0];
  const categoryLevel = category === "e2e" ? "e2e" : category === "integration" ? "integration" : null;
  const categoryMismatch = categoryLevel !== null && level !== categoryLevel;
  findings.push(finding("TEST-012", categoryMismatch ? "violation" : "passed", file,
    { category: categoryLevel, level }, "integration and e2e directories contain the same declared scenario level"));

  const facts = scenarioFacts(file);
  const scenarioRequired = level === "integration" || level === "e2e";
  const check = (key: keyof typeof HEADER_RULES, applicable: boolean, value: boolean | string, expected: string, { needsHeader = false, needsSyntax = false } = {}) => {
    const unavailable = !facts || needsHeader && facts.headerCount === 0 || needsSyntax && facts.syntaxValid !== true;
    const status = value === "passed" || value === "violation" || value === "unknown" ? value : value ? "passed" : "violation";
    findings.push(finding(HEADER_RULES[key], !applicable ? "not-applicable" : unavailable ? "unknown" : status,
      file, facts ? value : "unobserved", expected));
  };
  check("present", scenarioRequired, (facts?.headerCount ?? 0) > 0, "one scenario header");
  check("single", scenarioRequired || (facts?.headerCount ?? 0) > 0, (facts?.headerCount ?? 0) <= 1, "at most one scenario header", { needsHeader: true });
  check("position", scenarioRequired || (facts?.headerCount ?? 0) > 0, facts?.positionValid === true, "header before executable code", { needsHeader: true });
  check("syntax", scenarioRequired || (facts?.headerCount ?? 0) > 0, facts?.syntaxValid === true, "valid scenario header grammar", { needsHeader: true });
  for (const [key, tag] of [["scenarioId", "scenarioId"], ["targets", "targets"], ["description", "scenario"], ["flow", "flow"], ["expectation", "expectation"]] as const) {
    check(key, scenarioRequired || (facts?.headerCount ?? 0) > 0, declared(facts, tag), `non-empty @${tag.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, { needsHeader: true, needsSyntax: true });
  }
  const targetRefs = facts?.targetRefs ?? [];
  const knownOwners = new Set(system.owners.map(({ owner }) => owner));
  const targetResolutionStatuses = targetRefs.map((target) => {
    const declaration = system.owners.find(({ owner }) => owner === target.owner);
    const relativeSources = declaration?.sourceRoots.map((sourceRoot) => sourceRoot === declaration.root ? "." : sourceRoot.slice(declaration.root === "." ? 0 : declaration.root.length + 1)) ?? [];
    const validReference = knownOwners.has(target.owner) && (!target.unit || declaration?.units.includes(target.unit)) &&
      (!target.responsibility || normalizedPath(target.responsibility) && relativeSources.some((sourceRoot) => inside(sourceRoot, target.responsibility!)));
    if (!validReference) return "violation";
    if (!target.responsibility) return "passed";
    if (target.resolution === "absent") return "violation";
    if (target.resolution !== "present") return "unknown";
    return "passed";
  });
  const targetsResolved = !declared(facts, "targets") || targetRefs.length === 0 ? "unknown" :
    targetResolutionStatuses.includes("violation") ? "violation" : targetResolutionStatuses.includes("unknown") ? "unknown" : "passed";
  check("targetResolves", scenarioRequired || (facts?.headerCount ?? 0) > 0, targetsResolved, "all @targets resolve to declared owners/units and existing responsibilities", { needsHeader: true, needsSyntax: true });
  const requirementRefs = facts?.requirementRefs ?? [];
  const knownRequirements = new Set(system.requirements.map(({ id }) => id));
  const requirementsResolve = facts?.headerCount === 0 ? false : requirementRefs.every((id) => knownRequirements.has(id));
  check("requirementResolves", scenarioRequired || (facts?.headerCount ?? 0) > 0, requirementsResolve, "all @covers IDs resolve to declared behavior requirements", { needsHeader: true, needsSyntax: true });
  const scenarioId = facts?.scenarioId ?? facts?.values?.scenarioId ?? null;
  const occurrences = scenarioId ? allFiles.filter((entry) => !nonTestScenarioRoles.has(entry.role) && isTestRole(entry) &&
    (scenarioFacts(entry)?.scenarioId === scenarioId || scenarioFacts(entry)?.values?.scenarioId === scenarioId)).length : 0;
  check("scenarioIdUnique", scenarioRequired || (facts?.headerCount ?? 0) > 0, declared(facts, "scenarioId") && scenarioId ? occurrences <= 1 : "unknown", "scenario ID unique across repository", { needsHeader: true, needsSyntax: true });
  return findings;
}

/** Evaluate owner source-root presence from repository inventory facts. */
export function evaluateTestingSourceRoots(system: TestingSystemModel, sourceRoots: readonly TestingSourceRootFact[] = []): TestingFinding[] {
  if (!system || system.apiVersion !== "monoatlas.testing-system/v1") throw new TestingSystemError([{ field: "apiVersion", code: "unsupported-version", relatedFields: [], message: "Expected a resolved monoatlas.testing-system/v1." }]);
  return sourceRoots.map((fact) => {
    const owner = system.owners.find((entry) => entry.owner === fact?.owner);
    const declared = owner?.sourceRoots.includes(fact?.path) === true;
    const factComplete = fact && typeof fact.owner === "string" && typeof fact.path === "string" && typeof fact.variant === "string" &&
      ["file", "directory", "file-or-directory"].includes(fact.expectedKind) &&
      ["file", "directory", "missing", "other", "unknown", "blocked-by-file"].includes(fact.actualKind) &&
      ["present", "absent", "wrong-kind", "unknown"].includes(fact.status) && typeof fact.generated === "boolean";
    const expectedKind = fact?.expectedKind === "file-or-directory" ? "file or directory" : fact?.expectedKind ?? "declared entry";
    const expectedMatch = fact?.expectedKind === "file-or-directory"
      ? ["file", "directory"].includes(fact?.actualKind) : fact?.actualKind === fact?.expectedKind;
    const status = !factComplete || !owner ? "unknown"
      : owner.management !== "managed" || !declared ? "not-applicable"
        : fact.status === "unknown" ? "unknown"
          : fact.status === "present" && expectedMatch ? "passed" : "violation";
    const variant = fact?.variant ?? "selected variant";
    const expected = `${expectedKind} in variant ${variant}`;
    const observed = fact?.actualKind ?? "unknown";
    const reason = status === "violation"
      ? `Owner ${fact.owner} declares source root ${fact.path}, but it does not resolve to the expected ${expectedKind} in variant ${fact.variant}.`
      : status === "unknown" && fact.generated && fact.actualKind === "missing"
        ? `Source root ${fact.path} is declared as generated; its presence remains unknown until the build prerequisite for variant ${variant} has run.`
        : status === "unknown" ? `The source root ${fact?.path ?? "<unknown>"} could not be established from complete inventory facts.` : undefined;
    return finding("TEST-037", status, { path: fact?.path }, observed, expected, reason);
  });
}

/** Aggregate file observations without promoting missing parser facts to passed. */
export function evaluateTestingFacts(system: TestingSystemModel, { files = [], sourceRoots = [], controls = {} }: {
  readonly files?: readonly TestingFileFacts[];
  readonly sourceRoots?: readonly TestingSourceRootFact[];
  readonly controls?: Readonly<Record<string, false | { readonly enabled?: boolean; readonly severity?: string | null }>>;
} = {}): { readonly findings: readonly TestingFinding[]; readonly capabilities: Readonly<Record<string, string>> } {
  const findings = [...files.flatMap((file) => evaluateTestingSystemFile(system, file, { allFiles: files })),
    ...evaluateTestingSourceRoots(system, sourceRoots)];
  return { findings: findings.map((entry) => {
    const control = controls[entry.ruleId];
    return { ...entry, enabled: control !== false && control?.enabled !== false,
      severity: control && typeof control === "object" ? control.severity ?? null : null };
  }),
    capabilities: { inventory: "observed", metadata: "observed", imports: "unavailable", execution: "not-run", coverage: "not-run" } };
}

const projectedRuleIds = testingSystemCatalog.ruleIds;
export const TESTING_SYSTEM_RULE_IDS = Object.freeze([
  projectedRuleIds.mirror, projectedRuleIds.name, projectedRuleIds.owner, projectedRuleIds.subjectPlace, projectedRuleIds.directoryLevel,
  ...projectedRuleIds.scenarioHeader, projectedRuleIds.participantConsistency, projectedRuleIds.suiteAssigned,
  projectedRuleIds.suitesOverlap, projectedRuleIds.declaredDiscovered, projectedRuleIds.discoveredModeled,
  projectedRuleIds.activeCases, projectedRuleIds.skips, projectedRuleIds.coverageDenominator,
  projectedRuleIds.coverageThreshold, projectedRuleIds.requirementLinked, projectedRuleIds.nodePlaywrightAsyncAssertions,
  projectedRuleIds.playwrightBrowserOperations, projectedRuleIds.sourceRootExists,
]);
const ownerScope = (reference: TestingOwnerReference): TestingOwnerScope => {
  if (reference === "repository") return { kind: "repository" };
  const [kind, id] = reference.split(":", 2);
  if (kind === "application") return { kind, applicationId: id };
  if (kind === "package") return { kind, packageId: id };
  return { kind: "technical", technicalId: id };
};
const ownerAffects = (reference: TestingOwnerReference) => {
  const kind = reference === "repository" ? "repository" : reference.split(":", 1)[0];
  return [kind, "test-files"];
};
function activationFor(ruleId: string, suites: readonly TestingSuiteDeclaration[], owner: ResolvedTestingOwner): TestingRuleApplicationProjection["activation"] {
  if (projectedRuleIds.scenarioHeader.includes(ruleId)) return suites.some(({ kind }) => ["integration", "e2e"].includes(kind))
    ? { status: "active", reason: "The owner declares integration or end-to-end scenarios." }
    : { status: "not-applicable", reason: "No integration or end-to-end suite is declared for this owner." };
  if (ruleId === projectedRuleIds.nodePlaywrightAsyncAssertions) return suites.some(({ runner }) => ["node-test", "playwright"].includes(runner))
    ? { status: "active", reason: "A supported Node test runner is declared." } : { status: "not-applicable", reason: "No Node test runner is declared." };
  if (ruleId === projectedRuleIds.playwrightBrowserOperations) return suites.some(({ runner }) => runner === "playwright")
    ? { status: "active", reason: "Playwright is declared." } : { status: "not-applicable", reason: "Playwright is not declared." };
  if (ruleId === projectedRuleIds.sourceRootExists) return owner?.management === "managed" && owner.sourceRoots.length
    ? { status: "active", reason: "The managed testing owner declares active source roots." }
    : { status: "not-applicable", reason: "No managed source root is declared for this testing owner." };
  return { status: "active", reason: "The testing-system contract declares this requirement." };
}

/** Browser-safe declaration projection. It reports controls and activation while all execution stays not-run. */
export function getTestingSystemProjection(system: TestingSystemModel,
  controls: Readonly<Record<string, false | { readonly enabled?: boolean; readonly severity?: string | null; readonly exceptions?: readonly string[] }>> = {}): TestingSystemProjection {
  if (!system || system.apiVersion !== "monoatlas.testing-system/v1") throw new TestingSystemError([{ field: "apiVersion", code: "unsupported-version", relatedFields: [], message: "Expected a resolved monoatlas.testing-system/v1." }]);
  return { apiVersion: "monoatlas.testing-system-inspection/v1", convention: system.convention,
    owners: system.owners.map((owner): TestingSystemProjection["owners"][number] => {
      const suites = system.suites.filter((suite) => suite.owner === owner.owner);
      const requirements = system.requirements.filter((requirement) => requirement.owner === owner.owner);
      const ruleApplications = TESTING_SYSTEM_RULE_IDS.map((ruleId): TestingRuleApplicationProjection => {
        const value = controls[ruleId];
        const control: TestingRuleApplicationProjection["controls"] = value === false ? { status: "declared", enabled: false, severity: null, exceptions: [] }
          : value && typeof value === "object" ? { status: "declared", enabled: value.enabled !== false,
            severity: value.severity ?? null, exceptions: [...(value.exceptions ?? [])] }
            : { status: "unresolved", enabled: null, severity: null, exceptions: [] };
        const activation = activationFor(ruleId, suites, owner);
        const affects = [...new Set(suites.flatMap((suite) => suite.participants.map(({ owner: participant }) => participant).filter((value) => value !== null)))];
        return { id: `${owner.owner}:${ruleId}`, ruleId, module: "tests", scope: ownerScope(owner.owner),
          affects: affects.length ? affects : [owner.owner], activation, controls: control,
          parameters: { owner: owner.owner, sourceRoots: [...owner.sourceRoots],
            sourceRootKinds: structuredClone(owner.sourceRootKinds ?? {}),
            generatedSourceRoots: [...(owner.generatedSourceRoots ?? [])],
            sourceRootVariants: structuredClone(owner.sourceRootVariants ?? {}), testRoot: owner.testRoot,
            suiteIds: suites.map(({ id }) => id), requirementIds: requirements.map(({ id }) => id) },
          execution: { status: "not-run" } };
      });
      return { owner: owner.owner, ownerKind: owner.ownerKind, root: owner.root, module: "tests", scope: ownerScope(owner.owner),
        affects: ownerAffects(owner.owner), management: owner.management, reason: owner.reason,
        sourceRoots: [...owner.sourceRoots], testRoot: owner.testRoot,
        suites: suites.map((suite): TestingSuiteInspection => ({ id: suite.id, kind: suite.kind, runner: suite.runner, runnerVersion: suite.runnerVersion,
          bridgeVersion: suite.bridgeVersion, crossOwnerPlacement: suite.crossOwnerPlacement ?? "repository",
          variants: structuredClone(suite.variants), requiredCapabilities: [...suite.requiredCapabilities],
          participants: structuredClone(suite.participants), coverage: structuredClone(suite.coverage),
          environmentVariables: structuredClone(suite.environmentVariables ?? {}), execution: { status: "not-run" } })),
        requirements: requirements.map((requirement): TestingRequirementInspection => ({ id: requirement.id, critical: requirement.critical,
          variants: [...requirement.variants], review: { required: requirement.review.required, status: requirement.review.reviewedAt ? "recorded" : "insufficient" },
          execution: { status: "not-run" } })), ruleApplications,
      };
    }), gates: structuredClone(system.gates), quarantine: structuredClone(system.quarantine),
    deviations: structuredClone(system.deviations), execution: { status: "not-run" } };
}

export type TestingOwnerReference = "repository" | `application:${string}` | `package:${string}` | `technical:${string}`;
export type TestingLevel = "unit" | "integration" | "e2e";
export type TestingRunner = "vitest" | "node-test" | "playwright" | "external";
export type TestingCapability = "inventory" | "imports" | "quality" | "discovery" | "results" | "coverage";
type TestingRuleRunnerStatus = "supported" | "not-applicable";
export type TestingScenarioTarget = { readonly owner: TestingOwnerReference; readonly unit?: string; readonly responsibility?: string };
export type TestingScenarioTargetFact = TestingScenarioTarget & { readonly resolution?: "present" | "absent" | "unknown" };
type TestingOwnerScope = { readonly kind: "repository" } | { readonly kind: "application"; readonly applicationId: string } |
  { readonly kind: "package"; readonly packageId: string } | { readonly kind: "technical"; readonly technicalId: string };
export interface TestingOwnerDeclaration {
  readonly owner: TestingOwnerReference;
  /** Owner-relative production roots mirrored beneath testRoot. */
  readonly sourceRoots: readonly string[];
  /** Optional exact kind for roots whose file/directory meaning is ambiguous; keys are owner-relative sourceRoots paths. */
  readonly sourceRootKinds?: Readonly<Record<string, "file" | "directory">>;
  /** Owner-relative roots materialized by a declared build prerequisite are unknown until that build has run. */
  readonly generatedSourceRoots?: readonly string[];
  /** Optional owner-relative source root to active suite variant IDs; omitted roots apply to every owner variant. */
  readonly sourceRootVariants?: Readonly<Record<string, readonly string[]>>;
  readonly testRoot: string;
  readonly management: "managed" | "unmanaged" | "no-executable";
  readonly reason: string | null;
}
export interface TestingCommand { readonly executable: string; readonly args: readonly string[] }
interface TestingReadiness {
  readonly kind: "command" | "http" | "tcp";
  readonly target: string | null;
  readonly command: TestingCommand | null;
  readonly timeoutMs: number;
  readonly intervalMs: number;
}
export interface TestingParticipant {
  readonly owner: TestingOwnerReference | null;
  readonly kind: "real" | "mock" | "resource";
  readonly resource: string | null;
  readonly deployment: null | { readonly id: string | null; readonly immutable: boolean; readonly reason: string | null };
  readonly lifecycle: { readonly start: TestingCommand | null; readonly readiness: TestingReadiness | null; readonly cleanup: TestingCommand | null };
}
export interface TestingVariant {
  readonly id: string;
  readonly required: boolean;
  readonly project: string | null;
  readonly platform: "any" | "linux" | "macos" | "windows";
  readonly shards: readonly string[];
}
export interface TestingCoverage {
  readonly mode: "none" | "report" | "enforce";
  readonly metrics: readonly ("lines" | "branches" | "functions" | "statements")[];
  readonly thresholds: Readonly<Partial<Record<"lines" | "branches" | "functions" | "statements", number>>>;
  readonly include: readonly string[];
  readonly exclude: readonly { readonly path: string; readonly reason: string }[];
}
export interface TestingSuiteDeclaration {
  readonly id: string;
  readonly owner: TestingOwnerReference;
  readonly kind: TestingLevel;
  readonly runner: TestingRunner;
  readonly runnerVersion: string;
  /** Null for native adapters; exact monoatlas.test-bridge protocol for external runners. */
  readonly bridgeVersion: string | null;
  readonly cwd: string;
  readonly config: string | null;
  readonly command: TestingCommand | null;
  readonly retryPolicy: { readonly retries: number };
  readonly requiredCapabilities: readonly TestingCapability[];
  readonly files: { readonly include: readonly string[]; readonly exclude: readonly string[] };
  readonly timeoutMs: number;
  readonly environment: "node" | "jsdom" | "browser";
  readonly participants: readonly TestingParticipant[];
  readonly variants: readonly TestingVariant[];
  readonly prerequisites: readonly { readonly argv: readonly string[]; readonly cwd: string; readonly timeoutMs: number }[];
  readonly coverage: TestingCoverage;
  /** Location policy for scenarios targeting multiple owners. Defaults to the repository test root. */
  readonly crossOwnerPlacement?: "repository" | "suite-owner";
  /** Classification and presence policy only. Actual values come from the execution environment and never enter a report. */
  readonly environmentVariables?: Readonly<Record<string, { readonly classification: "public" | "private" | "secret"; readonly required: boolean }>>;
}
export interface TestingSystemGate {
  readonly id: string;
  readonly scopeOwners: readonly TestingOwnerReference[];
  readonly requiredSuites: readonly { readonly suite: string; readonly variants: readonly string[] }[];
  readonly requiredCapabilities: readonly TestingCapability[];
  readonly policy: { readonly allowSkip: boolean; readonly allowFlaky: boolean; readonly allowQuarantine: boolean };
}
export interface TestingRequirement {
  readonly id: string;
  readonly owner: TestingOwnerReference;
  readonly description: string;
  readonly critical: boolean;
  readonly variants: readonly string[];
  readonly review: { readonly required: boolean; readonly reviewer: string | null; readonly reviewedAt: string | null; readonly scope: string | null };
}
export interface TestingQuarantine {
  readonly suite: string;
  readonly caseId: string | null;
  readonly variant: string;
  readonly reason: string;
  readonly maintainer: string;
  readonly issue: string;
  readonly expiresAt: string;
}
export interface TestingDeviation {
  readonly ruleId: string;
  readonly path: string;
  readonly reason: string;
  readonly maintainer: string;
  readonly issue: string;
  readonly expiresAt: string;
}
export interface TestingSystemDeclaration {
  readonly apiVersion: "monoatlas.testing-system/v1";
  readonly convention: "owner-mirror/v1";
  readonly owners: readonly TestingOwnerDeclaration[];
  readonly suites: readonly TestingSuiteDeclaration[];
  readonly gates: readonly TestingSystemGate[];
  readonly requirements: readonly TestingRequirement[];
  readonly quarantine: readonly TestingQuarantine[];
  readonly deviations: readonly TestingDeviation[];
}
interface ResolvedTestingOwner extends TestingOwnerDeclaration {
  /** Repository-relative paths after resolving the existing owner root. */
  readonly root: string;
  readonly sourceRoots: readonly string[];
  readonly testRoot: string;
  readonly ownerKind: "application" | "package" | "technical" | "repository";
  readonly units: readonly string[];
  readonly unitPaths: Readonly<Record<string, string>>;
}
export interface TestingSystemModel extends Omit<TestingSystemDeclaration, "owners" | "suites"> {
  readonly owners: readonly ResolvedTestingOwner[];
  readonly suites: readonly (TestingSuiteDeclaration & { readonly ownerRoot: string | null })[];
}
interface TestingHeaderFacts {
  readonly headerCount: number;
  readonly positionValid?: boolean;
  readonly syntaxValid?: boolean;
  readonly declared?: Readonly<Record<string, boolean>>;
  readonly targetRefs?: readonly TestingScenarioTargetFact[];
  readonly requirementRefs?: readonly string[];
  readonly scenarioId?: string | null;
  readonly values?: { readonly scenarioId?: string | null };
  readonly placeholderFields?: readonly string[];
}
export interface TestingFileFacts {
  readonly path: string;
  readonly role: string;
  readonly executable?: boolean;
  readonly language?: string;
  readonly owner?: TestingOwnerReference | null;
  readonly ownerStatus?: "resolved" | "unavailable" | "unmanaged" | "ambiguous";
  readonly level?: TestingLevel | null;
  readonly targets?: readonly TestingScenarioTarget[];
  readonly responsibility?: string | null;
  readonly suiteId?: string | null;
  readonly scenario?: { readonly facts: TestingHeaderFacts };
  readonly scenarioFacts?: TestingHeaderFacts;
}
export interface TestingSourceRootFact {
  readonly owner: TestingOwnerReference;
  readonly path: string;
  readonly variant: string;
  readonly expectedKind: "file" | "directory" | "file-or-directory";
  readonly actualKind: "file" | "directory" | "missing" | "other" | "unknown" | "blocked-by-file";
  readonly status: "present" | "absent" | "wrong-kind" | "unknown";
  readonly generated: boolean;
}
export interface TestingFinding {
  readonly ruleId: string;
  readonly status: "violation" | "passed" | "unknown" | "not-applicable";
  readonly file?: string;
  readonly observed: unknown;
  readonly expected: unknown;
  readonly reason?: string;
  readonly enabled?: boolean;
  readonly severity?: string | null;
}
interface TestingRuleApplicationProjection {
  readonly id: string;
  readonly ruleId: string;
  readonly module: "tests";
  readonly scope: TestingOwnerScope;
  readonly affects: readonly string[];
  readonly activation: { readonly status: "active" | "not-applicable"; readonly reason: string };
  readonly controls: { readonly status: "declared" | "unresolved"; readonly enabled: boolean | null; readonly severity: string | null; readonly exceptions: readonly string[] };
  readonly parameters: {
    readonly owner: TestingOwnerReference;
    readonly sourceRoots: readonly string[];
    readonly sourceRootKinds: Readonly<Record<string, "file" | "directory">>;
    readonly generatedSourceRoots: readonly string[];
    readonly sourceRootVariants: Readonly<Record<string, readonly string[]>>;
    readonly testRoot: string;
    readonly suiteIds: readonly string[];
    readonly requirementIds: readonly string[];
  };
  readonly execution: { readonly status: "not-run" };
}
interface TestingSuiteInspection {
  readonly id: string;
  readonly kind: TestingLevel;
  readonly runner: TestingRunner;
  readonly runnerVersion: string;
  readonly bridgeVersion: string | null;
  readonly crossOwnerPlacement: "repository" | "suite-owner";
  readonly variants: readonly TestingVariant[];
  readonly requiredCapabilities: readonly TestingCapability[];
  readonly participants: readonly TestingParticipant[];
  readonly coverage: TestingCoverage;
  readonly environmentVariables: Readonly<Record<string, { readonly classification: "public" | "private" | "secret"; readonly required: boolean }>>;
  readonly execution: { readonly status: "not-run" };
}
interface TestingRequirementInspection {
  readonly id: string;
  readonly critical: boolean;
  readonly variants: readonly string[];
  readonly review: { readonly required: boolean; readonly status: "recorded" | "insufficient" };
  readonly execution: { readonly status: "not-run" };
}
export interface TestingSystemProjection {
  readonly apiVersion: "monoatlas.testing-system-inspection/v1";
  readonly convention: "owner-mirror/v1";
  readonly owners: readonly {
    readonly owner: TestingOwnerReference;
    readonly ownerKind: "application" | "package" | "technical" | "repository";
    readonly root: string;
    readonly module: "tests";
    readonly scope: TestingOwnerScope;
    readonly affects: readonly string[];
    readonly management: TestingOwnerDeclaration["management"];
    readonly reason: string | null;
    readonly sourceRoots: readonly string[];
    readonly testRoot: string;
    readonly suites: readonly TestingSuiteInspection[];
    readonly requirements: readonly TestingRequirementInspection[];
    readonly ruleApplications: readonly TestingRuleApplicationProjection[];
  }[];
  readonly gates: readonly TestingSystemGate[];
  readonly quarantine: readonly TestingQuarantine[];
  readonly deviations: readonly TestingDeviation[];
  readonly execution: { readonly status: "not-run" };
}
export interface TestingSystemIssue { readonly field: string; readonly code: string; readonly message: string; readonly relatedFields: readonly string[] }
