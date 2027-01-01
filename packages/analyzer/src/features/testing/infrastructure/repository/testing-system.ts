import fs from "node:fs";
import path from "node:path";

import { Minimatch } from "minimatch";

import { evaluateTestingSourceRoots, evaluateTestingSystemFile, resolveTestingExecutionPolicyRuleIds, resolveTestingSystem, resolveVitestPolicy, type TestingFileFacts, type TestingSourceRootFact } from "#src/features/architecture/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { observeRepositorySelection, type RepositorySelection } from "#src/features/repository/selection.js";
import { collectTestingInventory, moduleRootForPublicApi, testingSuiteRunner } from "#src/features/repository/typescript.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";
import { assessTestExecutionPolicy } from "#src/features/testing/domain/test-execution-policy.js";
import { evaluateTestingParticipants } from "#src/features/testing/domain/testing-participants.js";
import { recognizeTestExecutionPolicy } from "#src/features/testing/infrastructure/repository/test-execution-policy.js";
import { inspectTestingParticipants } from "#src/features/testing/infrastructure/repository/testing-participants.js";
import { analyzeTestQuality } from "#src/features/testing/infrastructure/repository/testing-quality.js";

type System = ReturnType<typeof resolveTestingSystem>;
type Owner = System["owners"][number];
type OwnerId = string | null | undefined;
type Inventory = ReturnType<typeof collectTestingInventory>;
type FileFact = Inventory["files"][number];
type SourceRoot = Inventory["sourceRoots"][number];
type SuiteEntry = { suite: System["suites"][number]; include: Minimatch[]; exclude: Minimatch[] };
type Suites = Map<OwnerId, SuiteEntry[]>;
interface Model {
  applications: readonly {id: string; rules?: object; units?: readonly {id: string; path?: string | null}[]}[];
  testingSystem?: object;
}
interface Config {
  model: Model;
  testingSystem?: object;
  tooling: {rules: object; ignores?: readonly string[]; respectGitignore?: boolean};
}
interface Edge {
  path: string; sourceTarget?: string | null; status?: string; installedManifest?: unknown;
  public?: boolean | null; toWorkspaceId?: string | null; specifier?: string | null;
  reason?: string | null; runtimeReason?: string;
  toOwner?: {kind?: string; applicationId?: string; unitId?: string} | null;
  line?: number; column?: number; dynamicLoadReview?: unknown;
}
interface Graph { status?: string; edges?: readonly Edge[] }
interface Input {
  root?: string; config?: Config; graph?: Graph | null; cacheDirectory?: string | null;
  inventory?: { files?: readonly {path: string}[]; selection?: RepositorySelection["summary"]; repositorySelection?: RepositorySelection };
}
type Controls = ReturnType<typeof controlsFor>;
type ControlsForOwner = (owner: OwnerId) => Controls;
interface Candidate extends Omit<FileFact, "scenario"> {
  scenario?: {facts: {headerCount: number; targetRefs: NonNullable<FileFact["scenario"]>["facts"]["targetRefs"][number][]}} | null;
  targets?: {owner: string; unit?: string; responsibility?: string}[];
  responsibility?: string;
}
type Diagnostic = ReturnType<typeof createDiagnostic>;
type PathCheck = { file: string; owner?: OwnerId; status: string };
type Finding = {ruleId: string; file?: string; line?: number; column?: number; status: string; observed: unknown; expected: unknown; reason?: string; message?: string};
interface UnknownFact {
  ruleIds: string[]; path: string | null; reason: string; observed?: unknown; line?: number; column?: number;
  dynamicLoadReview?: unknown; specifier?: string | null; tests?: string[];
  resolutionReason?: string | null; runtimeReason?: string;
}

type ParticipantInspection = ReturnType<typeof inspectTestingParticipants>;
type InspectionRecord = Omit<ReturnType<typeof testingPathRecords>[number], "owner"> & { owner: OwnerId };
type TestSystemCheck = {
  diagnostics: Diagnostic[];
  unknown: UnknownFact[];
  records: InspectionRecord[];
  inventory: Inventory | null;
  findings?: (Finding & { enabled: boolean; excepted: boolean; severity: string })[];
  observedParticipants?: ParticipantInspection["observations"];
  limitations?: (ParticipantInspection["limitations"][number] | { capability: string; path: string; reason: string })[];
  capabilities: Partial<Inventory["capabilities"]> & {
    status?: "not-declared";
    imports?: "partial";
    execution?: "not-run";
    coverage?: "not-run";
    participantTopology?: ParticipantInspection["capability"];
    workspaceInventory?: "available" | "not-provided";
  };
};

const BASE_TEST_EXECUTION_POLICY_RULES = ["TEST-038", "TEST-039", "TEST-040", "TEST-041", "TEST-044"] as const;
const STATE_ISOLATION_RULES = ["TEST-050", "TEST-051", "TEST-052"] as const;
const TEST_EXECUTION_POLICY_RULES = [...BASE_TEST_EXECUTION_POLICY_RULES, ...STATE_ISOLATION_RULES] as const;
const STATIC_RULES = ["TEST-001", "TEST-005", ...Array.from({ length: 20 }, (_, index) => `TEST-${String(index + 8).padStart(3, "0")}`), "TEST-037", ...TEST_EXECUTION_POLICY_RULES];
const QUALITY_RULES = ["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-018", "VITEST-019", "TEST-035", "TEST-036"];
const testingRuleDefinitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));
const RESERVED = new Set(["integration", "e2e", "fixtures", "support"]);
const PAYLOAD_ROLES = new Set(["fixture", "snapshot", "output", "vendor", "setup-config", "ignored"]);
const PATH_RULE_DESCRIPTIONS: Record<string, Record<string, string>> = {
  "TEST-001": {
    completed: "Checked the observed import graph for private access from these tests.",
    unknown: "The import graph is missing or has unresolved paths reachable from these tests.",
  },
  "TEST-025": {
    completed: "Compared declarations with the recognized test participant facts.",
    unknown: "Available facts do not establish the participant comparison for these tests.",
    "not-applicable": "No workspace participant comparison applies to these tests.",
  },
  "TEST-037": {
    completed: "Checked declared production source roots against the owner workspace and active test variants.",
    unknown: "A source-root path or generated source phase could not be established from the current inventory.",
    "not-applicable": "This owner has no active declared source root.",
  },
  "TEST-038": { completed: "Checked bounded Node server listen-port facts.", unknown: "A recognized Node server listen port could not be resolved statically.", "not-applicable": "No managed Vitest files are in scope." },
  "TEST-039": { completed: "Checked bounded Node filesystem write targets for fixed shared paths.", unknown: "A recognized Node write target could not be resolved statically.", "not-applicable": "No managed Vitest files are in scope." },
  "TEST-040": { completed: "Checked environment mutations in recognized concurrent Vitest cases.", unknown: "A recognized concurrent case or environment mutation could not be resolved statically.", "not-applicable": "No managed Vitest files are in scope." },
  "TEST-041": { completed: "Checked bounded Node filesystem writes against resolved owner source roots.", unknown: "A recognized Node write target could not be checked against owner source roots.", "not-applicable": "No managed Vitest files are in scope." },
  "TEST-044": { completed: "Checked recognized nested matlas check worker limits.", unknown: "A recognized nested matlas check command or argument array could not be resolved.", "not-applicable": "No managed Vitest files are in scope." },
  "TEST-050": { completed: "Checked global clock changes in concurrent Vitest cases and inherited hooks.", unknown: "A global clock operation or its concurrent test context could not be resolved.", "not-applicable": "No active v3 Vitest policy applies to this suite." },
  "TEST-051": { completed: "Checked global object mutations in concurrent Vitest cases and inherited hooks.", unknown: "A global object mutation or its concurrent test context could not be resolved.", "not-applicable": "No active v3 Vitest policy applies to this suite." },
  "TEST-052": { completed: "Checked process working-directory changes in concurrent Vitest cases and inherited hooks.", unknown: "A process cwd change or its concurrent test context could not be resolved.", "not-applicable": "No active v3 Vitest policy applies to this suite." },
};
const slash = (value: string) => value.split(path.sep).join("/");
const inside = (parent: string, child: string) => parent === "." || parent === child || child.startsWith(`${parent}/`);

function controlsFor(config: Config, ownerId: OwnerId) {
  const appId = ownerId?.startsWith("application:") ? ownerId.slice("application:".length) : null;
  const app = appId ? config.model.applications.find((entry) => entry.id === appId) : null;
  return { ...config.tooling.rules, ...(app?.rules ?? {}) };
}

function testingPathRecords(ruleId: string, owner: string, checks: PathCheck[], controls: Controls, inventoryKnown: boolean) {
  const control = getRuleControl(controls, ruleId);
  const pathsByStatus = new Map<string, string[]>();
  for (const { file, status } of checks) {
    const outcome = !control.enabled ? "disabled"
      : status !== "not-applicable" && isRuleExcepted(controls, ruleId, file) ? "excepted"
        : status;
    if (!pathsByStatus.has(outcome)) pathsByStatus.set(outcome, []);
    pathsByStatus.get(outcome)!.push(file);
  }
  if (!pathsByStatus.size) pathsByStatus.set(control.enabled ? "not-applicable" : "disabled", []);
  return [...pathsByStatus].map(([status, paths]) => ({
    executor: { provider: "monoatlas", integration: "native",
      rule: TEST_EXECUTION_POLICY_RULES.some((policyRuleId) => policyRuleId === ruleId) ? "testing-static-policy" : "testing-system" },
    ruleId, owner, status,
    scope: { kind: "paths", paths, exceptions: status === "excepted" ? paths : [],
      coverage: inventoryKnown && ["completed", "not-applicable"].includes(status) ? "observed" : "unknown",
      description: PATH_RULE_DESCRIPTIONS[ruleId][status] ?? `Static ${ruleId} inspection is ${status} for these paths.` },
  }));
}

function ownerForPath(system: System, filename: string, cache?: Map<string, Owner | null>) {
  if (cache?.has(filename)) return cache.get(filename);
  const candidates = system.owners.filter((owner) =>
    inside(owner.testRoot, filename) || owner.sourceRoots.some((sourceRoot) => inside(sourceRoot, filename)))
    .sort((left, right) => right.root.length - left.root.length);
  const owner = candidates[0] ?? system.owners.find(({ owner }) => owner === "repository") ?? null;
  cache?.set(filename, owner);
  return owner;
}

function compileSuites(system: System) {
  const byOwner: Suites = new Map();
  const compiled = system.suites.map((suite) => ({
    suite,
    include: suite.files.include.map((pattern) => new Minimatch(pattern, { dot: true })),
    exclude: suite.files.exclude.map((pattern) => new Minimatch(pattern, { dot: true })),
  }));
  for (const entry of compiled) {
    if (!byOwner.has(entry.suite.owner)) byOwner.set(entry.suite.owner, []);
    byOwner.get(entry.suite.owner)!.push(entry);
  }
  return byOwner;
}

function pathMatchesSuite(filename: string, entry: SuiteEntry) {
  return entry.include.some((matcher) => matcher.match(filename)) &&
    !entry.exclude.some((matcher) => matcher.match(filename));
}

function matchingSuitesForFile(suitesByOwner: Suites, owner: OwnerId, filename: string) {
  return (suitesByOwner.get(owner) ?? []).filter((entry) => pathMatchesSuite(filename, entry)).map(({ suite }) => suite);
}

function suiteForFile(suitesByOwner: Suites, file: Candidate) {
  const matches = matchingSuitesForFile(suitesByOwner, file.owner, file.path);
  return matches.length === 1 ? matches[0] : null;
}

function codeLocation(system: System, file: Candidate) {
  const owner = system.owners.find((entry) => entry.owner === file.owner);
  if (!owner || !inside(owner.testRoot, file.path)) return null;
  const relative = file.path.slice(owner.testRoot.length).replace(/^\//, "");
  if (!relative) return null;
  const top = relative.split("/")[0];
  if (RESERVED.has(top)) return null;
  const parent = path.posix.dirname(relative);
  if (parent === ".") return { owner, responsibility: null, relative, expectedDirectory: owner.testRoot };
  const sourceRoots = owner.sourceRoots.map((source) => source === owner.root ? "." : source.startsWith(`${owner.root}/`) ? source.slice(owner.root.length + 1) : source);
  const sourceRoot = sourceRoots.find((source) => parent === source || source === "." || parent.startsWith(`${source}/`));
  if (!sourceRoot) return { owner, responsibility: null, relative, expectedDirectory: `${owner.testRoot}/${sourceRoot ?? "<responsibility>"}` };
  return { owner, responsibility: parent, relative, expectedDirectory: `${owner.testRoot}/${parent}` };
}

function existingSourceResponsibility(location: ReturnType<typeof codeLocation>, productionDirectories: Set<string>) {
  if (!location?.responsibility) {
    const isDirectTest = location?.relative && path.posix.dirname(location.relative) === ".";
    return Boolean(isDirectTest && location.owner.sourceRoots.includes(location.owner.root));
  }
  const expected = path.posix.join(location.owner.root, location.responsibility);
  return productionDirectories.has(expected) || [...productionDirectories].some((directory) => inside(expected, directory));
}

function candidateForEvaluator(system: System, file: FileFact, owner: Owner | null | undefined, productionDirectories: Set<string>, inventoryComplete: boolean) {
  const copy: Candidate = { ...file, owner: owner?.owner ?? file.owner };
  const relative = owner && inside(owner.testRoot, file.path) ? file.path.slice(owner.testRoot.length).replace(/^\//, "") : "";
  const category = relative.split("/")[0];
  if (!copy.level && (category === "integration" || category === "e2e")) copy.level = category;
  if (owner && copy.role === "test" && !copy.scenario?.facts?.targetRefs?.length && !RESERVED.has(category)) {
    const location = codeLocation(system, copy);
    if (location?.responsibility) {
      copy.responsibility = location.responsibility;
      copy.targets = [{ owner: owner.owner, responsibility: location.responsibility }];
    } else copy.targets = [{ owner: owner.owner }];
  } else if (copy.scenario?.facts?.targetRefs?.length) {
    copy.targets = copy.scenario.facts.targetRefs.filter((target) => target.owner).map(({ owner: targetOwner, unit, responsibility }) =>
      ({ owner: targetOwner!, ...(unit ? { unit } : {}), ...(responsibility ? { responsibility } : {}) }));
  }
  if (copy.scenario?.facts?.targetRefs?.length) {
    copy.scenario = { ...copy.scenario, facts: { ...copy.scenario.facts,
      targetRefs: copy.scenario.facts.targetRefs.map((target) => {
        if (!target.responsibility) return target;
        const targetOwner = system.owners.find((entry) => entry.owner === target.owner);
        if (!targetOwner) return { ...target, resolution: "unknown" };
        const expected = path.posix.join(targetOwner.root, target.responsibility);
        const present = productionDirectories.has(expected) || [...productionDirectories].some((directory) => inside(expected, directory));
        return { ...target, resolution: present ? "present" : inventoryComplete ? "absent" : "unknown" };
      }) } };
  }
  copy.scenario ??= null;
  return copy;
}

function qualityExecutorRule(ruleId: string, runner: string) {
  return ruleId === "TEST-035" ? "test-async-assertions"
    : ruleId === "TEST-036" ? "playwright-async-operations" : `testing-quality/${runner}`;
}

function diagnostic(ruleId: string, file: string | undefined, root: string, controls: Controls, message: string, evidence: unknown, location?: Diagnostic["location"], runner?: string) {
  const relative = slash(path.relative(root, path.resolve(root, file ?? "")));
  const control = getRuleControl(controls, ruleId);
  if (!control.enabled || isRuleExcepted(controls, ruleId, relative)) return null;
  const definition = testingRuleDefinitions.get(ruleId);
  const executorRule = runner ? qualityExecutorRule(ruleId, runner) : null;
  const executor = definition?.executors.find(({ integration, rule }) => integration === "native" && (!executorRule || rule === executorRule));
  if (!definition?.capability || !definition.certainty || !executor?.provider || !executor.rule) {
    throw new TypeError(`Testing-system diagnostic ${ruleId} has no complete public registry mapping.`);
  }
  return createDiagnostic({
    ruleId,
    capability: definition.capability,
    provider: { id: executor.provider, rule: executor.rule },
    severity: control.severity ?? definition.defaultSeverity,
    certainty: definition.certainty as Diagnostic["certainty"],
    message,
    ...(file ? { location: { ...location, file: relative } } : {}),
    evidence,
  });
}

function readSource(root: string, filename: string) {
  try { return fs.readFileSync(path.resolve(root, filename), "utf8"); }
  catch { return null; }
}

function physicalTestUnit(system: System, testFile: Candidate) {
  const owner = system.owners.find((entry) => entry.owner === testFile.owner);
  if (!owner || !inside(owner.testRoot, testFile.path)) return null;
  const relative = testFile.path.slice(owner.testRoot.length).replace(/^\//, "");
  if (RESERVED.has(relative.split("/")[0])) return null;
  const responsibility = path.posix.dirname(relative);
  const sourcePath = responsibility;
  return Object.entries(owner.unitPaths ?? {}).filter(([, unitPath]) => inside(unitPath, sourcePath))
    .sort((left, right) => right[1].length - left[1].length)[0]?.[0] ?? null;
}

function isPublicUnitEntry(model: Model, edge: Edge, root: string, controlsForOwner: ControlsForOwner) {
  if (edge.toOwner?.kind !== "business-unit" || typeof edge.sourceTarget !== "string") return false;
  const applicationId = edge.toOwner.applicationId;
  const application = model.applications?.find((entry) => entry.id === applicationId);
  const unit = application?.units?.find((entry) => entry.id === edge.toOwner?.unitId);
  if (!unit || typeof unit.path !== "string") return false;
  const unitRoot = unit.path;
  const unitsRoot = path.posix.dirname(unitRoot);
  const publicEntrypoints = getRuleControl(controlsForOwner(`application:${applicationId}`), "BOUNDARY-007").options.entrypoints;
  return moduleRootForPublicApi(path.resolve(root, edge.sourceTarget), {
    root,
    paths: { features: unitsRoot },
    publicEntrypoints: publicEntrypoints as readonly string[] | undefined,
  }) === path.resolve(root, unitRoot);
}

function testSubjectAllowsPrivateEdge(system: System, model: Model, testFile: Candidate, edge: Edge, root: string, controlsForOwner: ControlsForOwner) {
  if (edge.public === true) return true;
  if (edge.public !== false && isPublicUnitEntry(model, edge, root, controlsForOwner)) return true;
  const targets = testFile.targets ?? [];
  if (targets.length !== 1 || edge.toOwner?.kind !== "business-unit") return false;
  const target = targets[0];
  const applicationId = target.owner?.startsWith("application:") ? target.owner.slice("application:".length) : null;
  if (!applicationId || target.owner !== testFile.owner || edge.toOwner.applicationId !== applicationId) return false;
  const localUnit = physicalTestUnit(system, testFile);
  return Boolean(localUnit && (!target.unit || target.unit === localUnit) && localUnit === edge.toOwner.unitId);
}

function reportPrivateImportEdge({ testFile, edge, root, controls, reported, findings, diagnostics }: {
  testFile: Candidate; edge: Edge; root: string; controls: Controls; reported: Set<string>;
  findings: (Finding & { enabled: boolean; excepted: boolean; severity: string })[]; diagnostics: Diagnostic[];
}): void {
  const key = `${testFile.path}\0${edge.path}\0${edge.line}\0${edge.sourceTarget}`;
  if (reported.has(key)) return;
  reported.add(key);
  const relative = slash(path.relative(root, path.resolve(root, edge.path)));
  const control = getRuleControl(controls, "TEST-001");
  findings.push({ ruleId: "TEST-001", status: "violation", file: edge.path, observed: edge.sourceTarget,
    expected: testFile.targets ?? [], reason: "Private implementation is outside the declared test subject.",
    enabled: control.enabled, excepted: isRuleExcepted(controls, "TEST-001", relative), severity: control.severity ?? "error" });
  const result = diagnostic("TEST-001", edge.path, root, controls,
    `Test import reaches private implementation at "${edge.sourceTarget}" outside its declared test subject. Import the subject's public entrypoint or keep a white-box test under the matching local responsibility.`,
    { test: testFile.path, importer: edge.path, target: edge.sourceTarget, subject: testFile.targets ?? [], line: edge.line ?? null });
  if (result) diagnostics.push(result);
}

function testImportFindings(system: System, model: Model, testFiles: Candidate[], graph: Input["graph"], root: string, controlsForOwner: ControlsForOwner) {
  const diagnostics: Diagnostic[] = [];
  const unknown: UnknownFact[] = [];
  const findings: (Finding & { enabled: boolean; excepted: boolean; severity: string })[] = [];
  const checks = [];
  const edgesByPath = new Map<string, Edge[]>();
  for (const edge of graph?.edges ?? []) {
    if (!edgesByPath.has(edge.path)) edgesByPath.set(edge.path, []);
    edgesByPath.get(edge.path)!.push(edge);
  }
  const reported = new Set<string>();
  const unresolvedEdges = new Map<string, { fact: UnknownFact; tests: Set<string> }>();
  const graphStatus = graph?.status === "not-run" ? "not-selected" : graph ? "completed" : "unknown";
  for (const testFile of testFiles) {
    const check = { file: testFile.path, owner: testFile.owner, status: graphStatus };
    checks.push(check);
    const controls = controlsForOwner(testFile.owner);
    const queue = [testFile.path];
    const visited = new Set<string>();
    while (queue.length) {
      const importer = queue.shift()!;
      if (visited.has(importer)) continue;
      visited.add(importer);
      for (const edge of edgesByPath.get(importer) ?? []) {
        if (edge.status === "builtin" || edge.status === "resolved" && edge.installedManifest &&
            !edge.toWorkspaceId && !edge.toOwner) continue;
        if (edge.status === "unknown" || edge.status === "unresolved" || !edge.sourceTarget) {
          check.status = "unknown";
          const reason = "The test import target is unresolved; private-access ownership cannot be established.";
          const key = JSON.stringify([edge.path, edge.line, edge.column, edge.specifier, reason,
            edge.reason, edge.runtimeReason, edge.dynamicLoadReview]);
          let group = unresolvedEdges.get(key);
          if (!group) {
            const fact: UnknownFact = { ruleIds: ["TEST-001"], path: edge.path, reason, specifier: edge.specifier,
              ...(edge.line !== undefined ? { line: edge.line } : {}),
              ...(edge.column !== undefined ? { column: edge.column } : {}),
              ...(edge.reason !== undefined ? { resolutionReason: edge.reason } : {}),
              ...(edge.runtimeReason !== undefined ? { runtimeReason: edge.runtimeReason } : {}),
              ...(edge.dynamicLoadReview ? { dynamicLoadReview: edge.dynamicLoadReview } : {}) };
            group = { fact, tests: new Set<string>() };
            unresolvedEdges.set(key, group);
          }
          group.tests.add(testFile.path);
          continue;
        }
        const isPrivateBusinessUnit = edge.toOwner?.kind === "business-unit" && edge.public !== true;
        if (isPrivateBusinessUnit && !testSubjectAllowsPrivateEdge(system, model, testFile, edge, root, controlsForOwner)) {
          reportPrivateImportEdge({ testFile, edge, root, controls, reported, findings, diagnostics });
        }
        // Carry test context only through helpers owned by the declared test roots.
        if (system.owners.some((owner) => inside(owner.testRoot, edge.sourceTarget!))) queue.push(edge.sourceTarget);
      }
    }
  }
  for (const { fact, tests } of unresolvedEdges.values()) unknown.push({ ...fact, tests: [...tests].sort() });
  return { diagnostics, unknown, findings, checks };
}

/** Static test convention checks. No runner is started and declarations never count as run evidence. */
type EmitFinding = (finding: Finding, controls: Controls, sourceRoot?: SourceRoot, recognitionLimit?: boolean) => void;
interface FileInspectionContext {
  root: string; system: System; vitestPolicy: ReturnType<typeof resolveVitestPolicy>; inventory: Inventory;
  allFiles: Candidate[]; sourceTestPaths: Set<string>; controlsForFile: ControlsForOwner;
  diagnostics: Diagnostic[]; unknown: UnknownFact[]; limitations: NonNullable<TestSystemCheck["limitations"]>;
  findings: (Finding & { enabled: boolean; excepted: boolean; severity: string })[];
  executionPolicyChecks: Record<string, PathCheck[]>; suitesByOwner: Suites; productionDirectories: Set<string>;
  runnerModuleCache: NonNullable<Parameters<typeof analyzeTestQuality>[0]["runnerModuleCache"]>;
}
function inspectVitestPolicyFile({ root, system, policy, file, owner, matchingSuites, controls, emitFinding, limitations,
  executionPolicyChecks }: {
  root: string; system: System; policy: NonNullable<ReturnType<typeof resolveVitestPolicy>>; file: Candidate; owner: Owner | undefined;
  matchingSuites: readonly System["suites"][number][]; controls: Controls; emitFinding: EmitFinding;
  limitations: NonNullable<TestSystemCheck["limitations"]>; executionPolicyChecks: Record<string, PathCheck[]>;
}): void {
    if (policy && file.owner && (file.executable || file.candidate) &&
        ["javascript", "typescript"].includes(file.language ?? "") && (!file.runner || file.runner === "vitest") &&
        owner?.management === "managed" && matchingSuites.some((suite) => testingSuiteRunner(suite) === "vitest")) {
      const source = readSource(root, file.path);
      const uniqueVitestSuite = matchingSuites.length === 1 && testingSuiteRunner(matchingSuites[0]) === "vitest"
        ? matchingSuites[0] : null;
      const stateIsolationActive = matchingSuites.some((suite) => STATE_ISOLATION_RULES.some((ruleId) =>
        resolveTestingExecutionPolicyRuleIds(system, suite.id).includes(ruleId)));
      const activePolicyRules = [...BASE_TEST_EXECUTION_POLICY_RULES,
        ...(stateIsolationActive ? STATE_ISOLATION_RULES : [])];
      const unknownReason = !uniqueVitestSuite
        ? "This file does not resolve to exactly one managed Vitest suite, so its execution-policy facts are not attributed to a unique run context."
        : source === null ? "Test source could not be read for static execution-policy recognition." : null;
      const recognized = source === null || !uniqueVitestSuite
        ? { facts: activePolicyRules.map((ruleId) => ({ kind: "recognition-unknown" as const,
          ruleId, file: file.path, line: 1, column: 1,
          reason: unknownReason ?? "Test source or suite attribution is unresolved." })) }
        : recognizeTestExecutionPolicy({ root, file: file.path, source, sourceRoots: system.owners.flatMap(({ sourceRoots }) => sourceRoots),
          cwd: path.resolve(root, uniqueVitestSuite.cwd ?? ".") });
      const activeFacts = recognized.facts.filter((fact) => activePolicyRules.includes(fact.kind === "recognition-unknown" ? fact.ruleId :
        fact.kind === "state-isolation" ? fact.ruleId : fact.kind === "listen" ? "TEST-038" : fact.kind === "write" ? "TEST-039" :
          fact.kind === "environment-mutation" ? "TEST-040" : "TEST-044"));
      // Dynamic operands limit recognition of one operation. Missing source, parse failures
      // and ambiguous attribution prevent inspection of the file and remain blocking unknowns.
      const inspected = !activeFacts.some(({ kind }) => kind === "recognition-unknown");
      const assessed = assessTestExecutionPolicy(activeFacts, policy.nestedAnalysis.matlasCheckMaxWorkers);
      const unknownRules = new Set<string>();
      const byOperation = new Map<string, { capability: string; path: string; line: number; column: number; reason: string; ruleIds: string[] }>();
      for (const finding of assessed) {
        emitFinding({ ...finding, message: finding.reason }, controls, undefined, inspected);
        if (finding.status !== "unknown") continue;
        unknownRules.add(finding.ruleId);
        if (!inspected || !getRuleControl(controls, finding.ruleId).enabled || isRuleExcepted(controls, finding.ruleId, file.path)) continue;
        const { line, column, reason } = finding;
        const key = JSON.stringify([line, column, reason]);
        const limitation = byOperation.get(key) ?? { capability: "test-execution-policy", path: file.path, line, column, reason, ruleIds: [] };
        limitation.ruleIds.push(finding.ruleId);
        byOperation.set(key, limitation);
      }
      limitations.push(...byOperation.values());
      for (const ruleId of activePolicyRules) executionPolicyChecks[ruleId].push({
        file: file.path, owner: file.owner, status: unknownRules.has(ruleId) ? "unknown" : "completed",
      });
    }
}

function inspectRunnerQualityFile({ root, file, matchingSuites, controls, runnerModuleCache, diagnostics, unknown, limitations }: {
  root: string; file: Candidate; matchingSuites: readonly System["suites"][number][]; controls: Controls;
  runnerModuleCache: NonNullable<Parameters<typeof analyzeTestQuality>[0]["runnerModuleCache"]>;
  diagnostics: Diagnostic[]; unknown: UnknownFact[]; limitations: NonNullable<TestSystemCheck["limitations"]>;
}): boolean {
  if (!( ["javascript", "typescript"].includes(file.language ?? "") && file.executable && file.runner && file.runner !== "vitest")) return false;
  const suite = matchingSuites.length === 1 ? matchingSuites[0] : null;
      if (!suite || testingSuiteRunner(suite) !== file.runner) {
        limitations.push({ capability: "test-quality", path: file.path,
          reason: "A unique declared suite does not resolve this recognized test API to a matching runner; runner-specific quality remains unavailable." });
        if (suite && ["node-test", "playwright"].includes(testingSuiteRunner(suite) ?? "")) unknown.push({ ruleIds: QUALITY_RULES, path: file.path,
          reason: `The recognized ${file.runner} test API conflicts with the suite's declared ${testingSuiteRunner(suite) ?? suite.runner} runner.` });
        return true;
      }
      const source = readSource(root, file.path);
      if (source === null) {
        limitations.push({ capability: "test-quality", path: file.path, reason: "Test source could not be read for runner quality analysis." });
        return true;
      }
      const result = analyzeTestQuality({ source, file: file.path, runner: file.runner, root,
        ruleControls: controls, controlPath: file.path, runnerModuleCache });
      for (const finding of result.diagnostics) {
        const mapped = diagnostic(finding.ruleId, finding.location?.file ?? file.path, root, controls,
          finding.message, finding.evidence, finding.location, file.runner);
        if (mapped) diagnostics.push(mapped);
      }
      for (const error of result.errors ?? []) unknown.push({ ruleIds: QUALITY_RULES, path: file.path,
        reason: error.message, line: error.line, column: error.column });
      if (!(result.errors?.length) && result.tests?.staticallyRecognized === 0) unknown.push({ ruleIds: QUALITY_RULES, path: file.path,
        reason: "The runner call is recognized, but no test declaration body was recognized for static quality inspection." });
      if (result.capabilities?.limitations?.length) limitations.push({ capability: "test-quality", path: file.path,
        reason: `Runner quality recognition is partial: ${result.capabilities.limitations.join(", ")}.` });
  return true;
}

function inspectTestingFiles({ root, system, vitestPolicy, inventory, allFiles, sourceTestPaths, controlsForFile,
  diagnostics, unknown, limitations, findings, executionPolicyChecks, suitesByOwner, productionDirectories, runnerModuleCache }: FileInspectionContext): EmitFinding {
  const emitFinding = (finding: Finding, controls: Controls, sourceRoot?: SourceRoot, recognitionLimit = false) => {
    const relative = slash(path.relative(root, path.resolve(root, finding.file ?? "")));
    const control = getRuleControl(controls, finding.ruleId);
    const excepted = isRuleExcepted(controls, finding.ruleId, relative);
    findings.push({ ...finding, enabled: control.enabled, excepted,
      severity: control.severity ?? testingRuleDefinitions.get(finding.ruleId)?.defaultSeverity ?? "error" });
    if (sourceRoot && (!control.enabled || excepted)) return;
    if (!control.enabled || excepted) return;
    if (finding.status === "unknown") {
      const reason = finding.reason ?? `Required facts for ${finding.ruleId} are unavailable.`;
      if (recognitionLimit) return;
      unknown.push({ ruleIds: [finding.ruleId], path: finding.file ?? null,
        reason, observed: finding.observed,
        ...(finding.line ? { line: finding.line } : {}), ...(finding.column ? { column: finding.column } : {}) });
      return;
    }
    if (finding.status !== "violation") return;
    const rendered = sourceRoot && testingRuleDefinitions.get(finding.ruleId)!.message
      .replace(/\{\{(\w+)\}\}/g, (_, key: keyof SourceRoot) => String(sourceRoot[key]));
    const result = diagnostic(finding.ruleId, finding.file, root, controls,
      finding.message ?? rendered ?? `${finding.expected ? `Expected ${typeof finding.expected === "string" ? finding.expected : JSON.stringify(finding.expected)}; ` : ""}observed ${typeof finding.observed === "string" ? finding.observed : JSON.stringify(finding.observed)}.${finding.reason ? ` ${finding.reason}` : ""}`,
      { ...sourceRoot, observed: finding.observed, expected: finding.expected, reason: finding.reason ?? null },
      finding.line ? { line: finding.line, ...(finding.column ? { column: finding.column } : {}) } : undefined);
    if (result) diagnostics.push(result);
  };

  for (const [index, finding] of evaluateTestingSourceRoots(system, inventory.sourceRoots as TestingSourceRootFact[]).entries()) {
    const sourceRoot = inventory.sourceRoots[index];
    emitFinding(finding, controlsForFile(sourceRoot.owner), sourceRoot);
  }

  for (const file of allFiles) {
    if (PAYLOAD_ROLES.has(file.role)) continue;
    const owner = system.owners.find((entry) => entry.owner === file.owner);
    const controls = controlsForFile(file.owner);
    for (const ruleId of [...STATIC_RULES, ...QUALITY_RULES]) {
      if (Object.keys(getRuleControl(controls, ruleId).options).length) throw new TypeError(`rules.${ruleId}.options does not accept options`);
    }
    if (file.candidate && file.sourceRoot && sourceTestPaths.has(file.path) && !["fixture", "snapshot", "output", "vendor", "setup-config"].includes(file.role)) {
      const result = diagnostic("TEST-005", file.path, root, controls,
        `Test file "${file.path}" is inside production source. Move it under the owner's tests root while preserving its responsibility mirror.`,
        { path: file.path, sourceRoot: file.sourceRoot });
      if (result) diagnostics.push(result);
    }
    if (!file.executable && !file.candidate) continue;
    const evaluated = evaluateTestingSystemFile(system, file as TestingFileFacts, { allFiles: allFiles as TestingFileFacts[] });
    for (const finding of evaluated) emitFinding(finding, controls);

    if ((file.executable || file.candidate) && owner && inside(owner.testRoot, file.path)) {
      const location = codeLocation(system, file);
      if (location && !RESERVED.has(location.relative.split("/")[0]) &&
          (!existingSourceResponsibility(location, productionDirectories) ||
            location.responsibility && path.posix.dirname(location.relative) !== location.responsibility)) {
        const result = diagnostic("TEST-008", file.path, root, controls,
          `Local test "${file.path}" must mirror an existing source responsibility under "${location.expectedDirectory}/".`,
          { path: file.path, expected: location.expectedDirectory, responsibilityExists: existingSourceResponsibility(location, productionDirectories) });
        if (result) diagnostics.push(result);
      }
    }

    const matchingSuites = matchingSuitesForFile(suitesByOwner, file.owner, file.path);
    if (vitestPolicy) inspectVitestPolicyFile({ root, system, policy: vitestPolicy, file, owner, matchingSuites, controls, emitFinding, limitations, executionPolicyChecks });

    if (matchingSuites.length !== 1) {
      const ruleId = matchingSuites.length > 1 ? "TEST-027" : "TEST-026";
      const result = diagnostic(ruleId, file.path, root, controls,
        matchingSuites.length > 1
          ? `Test file "${file.path}" matches more than one primary suite: ${matchingSuites.map(({ id }) => id).join(", ")}.`
          : `Test file "${file.path}" must be assigned to exactly one primary test suite.`,
        { path: file.path, matchingSuites: matchingSuites.map(({ id }) => id) });
      if (result) diagnostics.push(result);
    }

    if (inspectRunnerQualityFile({ root, file, matchingSuites, controls, runnerModuleCache, diagnostics, unknown, limitations })) continue;

    if (file.candidate && !file.runner && ["javascript", "typescript"].includes(file.language ?? "")) {
      const assigned = matchingSuitesForFile(suitesByOwner, file.owner, file.path);
      if (assigned.length === 1 && ["node-test", "playwright"].includes(testingSuiteRunner(assigned[0]) ?? "")) {
        unknown.push({ ruleIds: QUALITY_RULES, path: file.path,
          reason: "A suite-selected test candidate has no statically recognized Node or Playwright test API." });
        limitations.push({ capability: "test-quality", path: file.path,
          reason: "The suite-selected candidate may use a wrapped or dynamically supplied runner API." });
      }
    }
  }

  return emitFinding;
}

function buildTestingRecords({ system, vitestPolicy, inventory, allFiles, testFiles, sourceTestPaths, diagnostics, unknown,
  executionPolicyChecks, controlsForFile, importChecks, participantChecks, suitesByOwner }: {
  system: System; vitestPolicy: ReturnType<typeof resolveVitestPolicy>; inventory: Inventory; allFiles: Candidate[];
  testFiles: Candidate[]; sourceTestPaths: Set<string>; diagnostics: Diagnostic[]; unknown: UnknownFact[];
  executionPolicyChecks: Record<string, PathCheck[]>; controlsForFile: ControlsForOwner;
  importChecks: PathCheck[]; participantChecks: PathCheck[]; suitesByOwner: Suites;
}): InspectionRecord[] {
  const records = [];
  const checksByRule: Record<string, PathCheck[]> = { "TEST-001": importChecks, "TEST-025": participantChecks,
    "TEST-037": inventory.sourceRoots.map(({ owner, path: file, status }) => ({ file, owner, status: status === "unknown" ? "unknown" : "completed" })),
    ...executionPolicyChecks };
  const inventoryKnown = !inventory.issues.length && inventory.capabilities.javascriptAst.status === "observed";
  for (const owner of system.owners) {
    const ownerFiles = allFiles.filter((file) => file.owner === owner.owner && (file.executable || file.candidate));
    const ownerRules = controlsForFile(owner.owner);
    for (const ruleId of STATIC_RULES) {
      if (!vitestPolicy && TEST_EXECUTION_POLICY_RULES.some((policyRuleId) => policyRuleId === ruleId)) continue;
      const pathChecks = checksByRule[ruleId];
      if (pathChecks) {
        records.push(...testingPathRecords(ruleId, owner.owner, pathChecks.filter((check) => check.owner === owner.owner), ownerRules, inventoryKnown));
        continue;
      }
      const control = getRuleControl(ownerRules, ruleId);
      const scopedFiles = ruleId === "TEST-005"
        ? [...sourceTestPaths].filter((filename) => ownerForPath(system, filename)?.owner === owner.owner)
        : ruleId === "TEST-037" ? inventory.sourceRoots.filter((fact) => fact.owner === owner.owner).map(({ path: filename }) => filename)
        : ownerFiles.map((file) => file.path);
      const count = diagnostics.filter((entry) => entry.ruleId === ruleId &&
        (scopedFiles.includes(entry.location?.file ?? "") || ownerFiles.some((file) => file.path === (entry.evidence as {test?: string} | undefined)?.test))).length;
      const exceptionPaths = scopedFiles.filter((filename) => isRuleExcepted(ownerRules, ruleId, filename));
      const headerApplicable = ownerFiles.some((file) => file.level === "integration" || file.level === "e2e");
      const applicable = ruleId === "TEST-005" || ruleId === "TEST-037" ? scopedFiles.length > 0
        : /^TEST-01[3-9]$|^TEST-02[0-4]$/.test(ruleId) ? headerApplicable
        : scopedFiles.length > 0;
      const hasUnknown = unknown.some((item) => item.ruleIds?.includes(ruleId) &&
        (!item.path || ownerFiles.some((file) => file.path === item.path) || scopedFiles.includes(item.path) || inside(owner.testRoot, item.path)));
      const coverage = !inventoryKnown || hasUnknown ? "unknown" : "observed";
      const status = !control.enabled ? "disabled"
        : !applicable ? "not-applicable"
        : scopedFiles.length > 0 && exceptionPaths.length === scopedFiles.length ? "excepted"
          : hasUnknown ? "unknown" : "completed";
      records.push({ executor: { provider: "monoatlas", integration: "native", rule: "testing-system" }, ruleId,
        owner: owner.owner, status,
        scope: { kind: "paths", paths: scopedFiles, exceptions: exceptionPaths,
          coverage: control.enabled ? coverage : "unknown",
          description: `${count} finding(s) emitted; static discovery does not establish test execution, runner discovery, coverage or behavior review.` } });
    }
  }
  for (const file of testFiles) {
    const suite = suiteForFile(suitesByOwner, file);
    const declaredRunner = suite && testingSuiteRunner(suite);
    const runner = declaredRunner === "node-test" || declaredRunner === "playwright" ? declaredRunner : null;
    if (!runner || !["javascript", "typescript"].includes(file.language ?? "") || !(file.executable || file.candidate)) continue;
    const ownerRules = controlsForFile(file.owner);
    for (const ruleId of QUALITY_RULES) {
      if (ruleId === "TEST-036" && runner !== "playwright") continue;
      const control = getRuleControl(ownerRules, ruleId);
      const excepted = isRuleExcepted(ownerRules, ruleId, file.path);
      const hasUnknown = unknown.some((item) => item.ruleIds?.includes(ruleId) && item.path === file.path);
      const count = diagnostics.filter((entry) => entry.ruleId === ruleId && entry.location?.file === file.path).length;
      const executorRule = qualityExecutorRule(ruleId, runner);
      records.push({ executor: { provider: "monoatlas", integration: "native", rule: executorRule }, ruleId,
        owner: file.owner, status: !control.enabled ? "disabled" : excepted ? "excepted" : hasUnknown ? "unknown" : "completed",
        scope: { kind: "paths", paths: [file.path], exceptions: excepted ? [file.path] : [], coverage: "unknown",
          description: `${count} finding(s) emitted; bounded runner AST recognition does not prove all wrapper semantics.` } });
    }
  }
  return records;
}

export function checkTestingSystem({ root = process.cwd(), config, inventory: workspaceInventory, graph, cacheDirectory }: Input = {}): TestSystemCheck {
  const declaration = config?.testingSystem ?? config?.model?.testingSystem;
  if (!config || !declaration) return { diagnostics: [], unknown: [], records: [], inventory: null, capabilities: { status: "not-declared" } };
  const system = resolveTestingSystem(config.model as Parameters<typeof resolveTestingSystem>[0], declaration as Parameters<typeof resolveTestingSystem>[1]);
  const vitestPolicy = resolveVitestPolicy(system);
  const suitesByOwner = compileSuites(system);
  const ownerPathCache = new Map<string, Owner | null>();
  const runnerModuleCache: NonNullable<Parameters<typeof analyzeTestQuality>[0]["runnerModuleCache"]> = new Map();
  const assignedTestFiles = [...new Set([
    ...(workspaceInventory?.files ?? []).map(({ path: filename }) => filename),
    ...(graph?.edges ?? []).flatMap((edge) => [edge.path, edge.sourceTarget]).filter((file): file is string => Boolean(file)),
  ])].filter((filename) => matchingSuitesForFile(suitesByOwner, ownerForPath(system, filename, ownerPathCache)?.owner, filename).length > 0);
  const inventory = collectTestingInventory({ root, owners: system.owners, suites: system.suites, assignedTestFiles,
    ignorePatterns: config?.tooling?.ignores ?? [],
    ...(workspaceInventory?.selection ? { selectionSummary: workspaceInventory.selection } : {}),
    selection: workspaceInventory?.repositorySelection ?? observeRepositorySelection(root, {
      respectGitignore: config.tooling?.respectGitignore,
    }), cacheDirectory: cacheDirectory ?? undefined });
  const diagnostics: Diagnostic[] = [];
  const unknown: UnknownFact[] = [];
  const limitations: NonNullable<TestSystemCheck["limitations"]> = [];
  const findings: (Finding & { enabled: boolean; excepted: boolean; severity: string })[] = [];
  const executionPolicyChecks: Record<string, PathCheck[]> = Object.fromEntries(TEST_EXECUTION_POLICY_RULES.map((ruleId) => [ruleId, []]));
  const productionDirectories = new Set<string>();
  for (const file of inventory.files) if (file.role === "production") {
    let directory = path.posix.dirname(file.path);
    while (directory !== ".") { productionDirectories.add(directory); directory = path.posix.dirname(directory); }
  }

  const allFiles = inventory.files.map((file) => {
    const owner = ownerForPath(system, file.path, ownerPathCache);
    return candidateForEvaluator(system, file, owner, productionDirectories, inventory.issues.length === 0);
  });
  const testFiles = allFiles.filter((file) => (file.executable || file.candidate) && !PAYLOAD_ROLES.has(file.role));
  const sourceTestPaths = new Set(inventory.files.filter((file) => file.candidate && file.sourceRoot && !PAYLOAD_ROLES.has(file.role) &&
    !system.owners.some((owner) => inside(owner.testRoot, file.path))).map((file) => file.path));
  const controlsByOwner = new Map<OwnerId, Controls>();
  const controlsForFile = (ownerId: OwnerId) => {
    if (!controlsByOwner.has(ownerId)) controlsByOwner.set(ownerId, controlsFor(config, ownerId));
    return controlsByOwner.get(ownerId)!;
  };

  const emitFinding = inspectTestingFiles({ root, system, vitestPolicy, inventory, allFiles, sourceTestPaths,
    controlsForFile, diagnostics, unknown, limitations, findings, executionPolicyChecks, suitesByOwner, productionDirectories,
    runnerModuleCache });

  const participantInspection = inspectTestingParticipants({ root, system, files: testFiles, graph });
  const participantEvaluation = evaluateTestingParticipants(system, { files: testFiles,
    observations: participantInspection.observations, limitations: participantInspection.limitations });
  for (const finding of participantEvaluation.findings) {
    const file = allFiles.find((entry) => entry.path === finding.file);
    emitFinding(finding, controlsForFile(file?.owner ?? ownerForPath(system, finding.file)?.owner));
  }
  limitations.push(...participantInspection.limitations);

  // The workspace graph is authoritative for import resolution; test context follows only into declared test roots.
  const importFindings = testImportFindings(system, config.model, testFiles, graph, root, controlsForFile);
  diagnostics.push(...importFindings.diagnostics);
  unknown.push(...importFindings.unknown);
  findings.push(...importFindings.findings);

  const records = buildTestingRecords({ system, vitestPolicy, inventory, allFiles, testFiles, sourceTestPaths, diagnostics, unknown,
    executionPolicyChecks, controlsForFile, importChecks: importFindings.checks, participantChecks: participantEvaluation.checks, suitesByOwner });

  return { diagnostics: diagnostics.sort((left, right) =>
    `${left.location?.file ?? ""}:${left.ruleId}`.localeCompare(`${right.location?.file ?? ""}:${right.ruleId}`)),
    findings, observedParticipants: participantInspection.observations, unknown, limitations, records, inventory,
    capabilities: { ...inventory.capabilities, imports: "partial", execution: "not-run", coverage: "not-run",
      participantTopology: participantInspection.capability, workspaceInventory: workspaceInventory ? "available" : "not-provided" } };
}

