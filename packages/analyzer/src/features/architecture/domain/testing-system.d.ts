import type { RepositoryModel, RepositoryModelConfig } from "#src/features/architecture/domain/repository-model.js";

export type TestingOwnerReference = "repository" | `application:${string}` | `package:${string}` | `technical:${string}`;
export type TestingLevel = "unit" | "integration" | "e2e";
export type TestingRunner = "vitest" | "node-test" | "playwright" | "external";
export type TestingCapability = "inventory" | "imports" | "quality" | "discovery" | "results" | "coverage";
export type TestingRuleRunnerStatus = "supported" | "not-applicable";
export type TestingScenarioTarget = { readonly owner: TestingOwnerReference; readonly unit?: string; readonly responsibility?: string };
/** Runtime inventory observation; never authored in the scenario header or testing configuration. */
export type TestingScenarioTargetFact = TestingScenarioTarget & { readonly resolution?: "present" | "absent" | "unknown" };
export type TestingOwnerScope = { readonly kind: "repository" } | { readonly kind: "application"; readonly applicationId: string } |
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
export interface TestingReadiness {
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
export interface TestingRuleApplicationProjection {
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
export interface TestingSuiteInspection {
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
export interface TestingRequirementInspection {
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
export class TestingSystemError extends TypeError { readonly issues: readonly TestingSystemIssue[] }
export const testingSystemConfigSchema: Readonly<Record<string, unknown>>;
export const testingSystemCatalog: Readonly<{
  readonly version: 1;
  readonly apiVersion: "monoatlas.testing-system/v1";
  readonly convention: "owner-mirror/v1";
  /** Exact runner versions; node-test entries are minimum versions for each supported Node.js major. */
  readonly runnerVersions: Readonly<Partial<Record<TestingRunner, readonly string[]>>>;
  readonly bridgeVersions: readonly string[];
  readonly capabilities: readonly TestingCapability[];
  readonly runnerProfiles: readonly TestingRunner[];
  readonly ruleRunners: Readonly<Record<string, Readonly<Record<TestingRunner, TestingRuleRunnerStatus>>>>;
  readonly profiles: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly ruleIds: Readonly<Record<string, string | readonly string[] | Readonly<Record<string, string>>>>;
}>;
export const TESTING_SYSTEM_RULE_IDS: readonly string[];
export function validateTestingSystemConfig(value: TestingSystemDeclaration, model?: RepositoryModel | RepositoryModelConfig): TestingSystemIssue[];
export function resolveTestingSystem(model: RepositoryModel, declaration: TestingSystemDeclaration): TestingSystemModel;
export function proposeTestingSystem(model: RepositoryModel, options?: {
  readonly sourceRootsByOwner?: Readonly<Record<string, readonly string[]>>;
  readonly suites?: readonly TestingSuiteDeclaration[];
  readonly gates?: readonly TestingSystemGate[];
  readonly requirements?: readonly TestingRequirement[];
  readonly quarantine?: readonly TestingQuarantine[];
  readonly deviations?: readonly TestingDeviation[];
}): TestingSystemDeclaration;
export function resolveTestingFileOwner(system: TestingSystemModel, path: string, options?: {
  readonly suiteId?: string | null; readonly preferredOwner?: TestingOwnerReference | null;
}): { readonly status: "resolved" | "ambiguous" | "unmanaged" | "unknown"; readonly owner: TestingOwnerReference | null; readonly candidates: readonly TestingOwnerReference[]; readonly source?: "suite" | "explicit" | "path"; readonly reason?: string };
export function inspectTestFile(system: TestingSystemModel, input: {
  readonly path: string; readonly owner?: TestingOwnerReference | null; readonly level?: TestingLevel;
  readonly targets?: readonly TestingScenarioTarget[]; readonly responsibility?: string | null; readonly suiteId?: string | null;
}): { readonly owner: TestingOwnerReference | null; readonly role: string; readonly level: TestingLevel | null;
  readonly targets: readonly TestingScenarioTarget[]; readonly expectedPath: string | null; readonly location: Readonly<Record<string, unknown>>; readonly suiteId: string | null };
export function evaluateTestingSystemFile(system: TestingSystemModel, file: TestingFileFacts, options?: { readonly allFiles?: readonly TestingFileFacts[] }): TestingFinding[];
export function evaluateTestingSourceRoots(system: TestingSystemModel, sourceRoots?: readonly TestingSourceRootFact[]): TestingFinding[];
export function evaluateTestingFacts(system: TestingSystemModel, input?: {
  readonly files?: readonly TestingFileFacts[];
  readonly sourceRoots?: readonly TestingSourceRootFact[];
  readonly controls?: Readonly<Record<string, { readonly enabled?: boolean; readonly severity?: string | null }>>;
}): { readonly findings: readonly TestingFinding[]; readonly capabilities: Readonly<Record<string, string>> };
export function getTestingSystemProjection(system: TestingSystemModel,
  controls?: Readonly<Record<string, false | { readonly enabled?: boolean; readonly severity?: string | null; readonly exceptions?: readonly string[] }>>): TestingSystemProjection;
export function getTestingCapabilities(runner: TestingRunner, language: string): {
  readonly runner: TestingRunner; readonly language: string; readonly capabilities: readonly TestingCapability[]; readonly unavailable: readonly TestingCapability[];
};
