export type TestingOwnerReference = "repository" | `application:${string}` | `package:${string}` | `technical:${string}`;

export type TestingLevel = "unit" | "integration" | "e2e";

export type TestingRunner = "vitest" | "node-test" | "playwright" | "external";

export type TestingCapability = "inventory" | "imports" | "quality" | "discovery" | "results" | "coverage";

/** Explicit repository-wide policy for managed Vitest suites.
 * @public
 */
export interface VitestPolicy {
  readonly scope: "all-managed-vitest";
  readonly execution: {
    readonly pool: "forks";
    readonly isolate: true;
    readonly fileParallelism: true;
    readonly sequenceConcurrent: false;
  };
  readonly nestedAnalysis: { readonly matlasCheckMaxWorkers: number };
}

/** Memory budget used to choose a stable per-worker limit for a test suite. */
export interface TestingBudget {
  readonly reserveCpu: number;
  readonly reserveMiB: number;
  readonly workerMiB: number;
}

/** Explicit suite-level limits and environment proof required by testing-system v3. */
export interface TestingExecutionPolicy {
  readonly environmentProof: "none" | "project" | "module";
  readonly maxWorkers: number | null;
  readonly maxConcurrency: number | null;
  readonly budget: TestingBudget | null;
}

export type TestingScenarioTarget = { readonly owner: TestingOwnerReference; readonly unit?: string; readonly responsibility?: string };

type TestingScenarioTargetFact = TestingScenarioTarget & { readonly resolution?: "present" | "absent" | "unknown" };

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
  /** Required, including explicit null, by testing-system v3. */
  readonly executionPolicy?: TestingExecutionPolicy | null;
  readonly participants: readonly TestingParticipant[];
  readonly variants: readonly TestingVariant[];
  readonly prerequisites: readonly { readonly argv: readonly string[]; readonly cwd: string; readonly timeoutMs: number }[];
  readonly coverage: TestingCoverage;
  /** Location policy for scenarios targeting multiple owners. Defaults to the repository test root. */
  readonly crossOwnerPlacement?: "repository" | "suite-owner";
  /** Classification and presence policy only. Actual values come from the execution environment and never enter a report. */
  readonly environmentVariables?: Readonly<Record<string, { readonly classification: "public" | "private" | "secret"; readonly required: boolean }>>;
}

/** Suite declaration required by testing-system v3. */
export interface TestingSuiteV3Declaration extends Omit<TestingSuiteDeclaration, "executionPolicy"> {
  readonly executionPolicy: TestingExecutionPolicy | null;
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

interface TestingSystemDeclarationFields {
  readonly convention: "owner-mirror/v1";
  readonly owners: readonly TestingOwnerDeclaration[];
  readonly gates: readonly TestingSystemGate[];
  readonly requirements: readonly TestingRequirement[];
  readonly quarantine: readonly TestingQuarantine[];
  readonly deviations: readonly TestingDeviation[];
}

/** Compatibility shape accepted by existing v1/v2 consumers. Prefer the version-specific v3 type for new declarations. */
export interface TestingSystemDeclaration extends TestingSystemDeclarationFields {
  readonly apiVersion: "monoatlas.testing-system/v1" | "monoatlas.testing-system/v2" | "monoatlas.testing-system/v3";
  /** Required, including explicit null, by v2 and v3; absent in v1. */
  readonly vitestPolicy?: VitestPolicy | null;
  readonly suites: readonly TestingSuiteDeclaration[];
}

export interface TestingSystemV3Declaration extends TestingSystemDeclarationFields {
  readonly apiVersion: "monoatlas.testing-system/v3";
  readonly vitestPolicy: VitestPolicy | null;
  readonly suites: readonly TestingSuiteV3Declaration[];
}

export interface ResolvedTestingOwner extends TestingOwnerDeclaration {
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

export interface TestingHeaderFacts {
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

export interface TestingSystemIssue { readonly field: string; readonly code: string; readonly message: string; readonly relatedFields: readonly string[] }

/** @public */
export type TestingRuleControl = false | { readonly enabled?: boolean; readonly severity?: string | null; readonly exceptions?: readonly string[] };
/** @public */
export type TestingRuleControls = Readonly<Record<string, TestingRuleControl>>;
