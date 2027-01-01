import fs from "node:fs";
import path from "node:path";

import { isMap, isNode, isSeq, parseDocument, stringify } from "yaml";

import { authoredConfigurationPath, authorRepositoryConfiguration, hasAuthoredArchitecture, isArchitectureDefaultsConfig } from "#src/features/architecture/index.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";
import { expandOperations } from "#src/features/changes/domain/change-plan-operations.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";
import { contentFingerprint, observeChangePath } from "#src/features/changes/infrastructure/repository/change-observation.js";
import type { JournalState, JournalStep } from "#src/features/changes/infrastructure/workspace/change-journal.types.js";
import { CONFIG_DIRECTORY, CONFIG_FILE_NAME, isConfigFragmentPath } from "#src/features/configuration/index.js";
import { loadConfigurationFiles, patchConfigurationFiles, readConfigurationFiles } from "#src/features/configuration/node.js";
import { assertSafeWriteTargets } from "#src/features/repository/observations.js";

type ConfigDocument = ReturnType<typeof parseDocument>;
type Contract = ChangePlan["targetContract"];
interface PackageTooling {
  typescript: { projects: string[]; manifest: string[] };
  tools: { typecheck: { projects: string[] } };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isSequence = (value: unknown): value is unknown[] => Array.isArray(value);

const outsideConfigurationScope = "Configuration update would change fields outside the selected plan scope. Recompute the plan.";

function appendReviewedSequence(document: ConfigDocument, path: (string | number)[], targetValues: unknown, allowedAddition: unknown) {
  const sequence: unknown = document.getIn(path, true);
  let currentValues: unknown = document.toJS();
  for (const key of path) currentValues = (currentValues as Record<string, unknown> | undefined)?.[key];
  if (!Array.isArray(currentValues) || !Array.isArray(targetValues) ||
      !isSeq(sequence) || typeof sequence.add !== "function") {
    throw new TypeError(`Configuration field ${path.join(".")} must remain a YAML sequence.`);
  }
  if (targetValues.length < currentValues.length || currentValues.some((value, index) =>
    canonicalJson(value) !== canonicalJson(targetValues[index]))) {
    throw new Error(`Configuration update would replace existing values in ${path.join(".")}. Recompute the plan.`);
  }
  const additions = targetValues.slice(currentValues.length);
  if (additions.length > 1 || additions.some((value) => canonicalJson(value) !== canonicalJson(allowedAddition))) {
    throw new Error(`Configuration update contains an unreviewed value in ${path.join(".")}. Recompute the plan.`);
  }
  for (const value of additions) sequence.add(value);
}

function appendPackageTestingScope(document: ConfigDocument, targetContract: Contract, packageId: string) {
  const configuration: unknown = document.toJS();
  const current = isRecord(configuration) ? configuration.testingSystem : undefined;
  if (!current) return;

  const target = targetContract.testingSystem;
  const owner = `package:${packageId}`;
  const expectedOwner = {
    owner,
    sourceRoots: ["src"],
    testRoot: "tests",
    management: "unmanaged",
    reason: "The owner was added by a repository change without an established primary test suite; declare its suite before treating testing as managed.",
  };
  appendReviewedSequence(document, ["testingSystem", "owners"], target?.owners, expectedOwner);

  if (!isRecord(current) || !isSequence(current.gates) || !isSequence(target?.gates) || current.gates.length !== target.gates.length) {
    throw new Error("Configuration update would replace testingSystem.gates while adding a package. Recompute the plan.");
  }
  for (const [index, gate] of current.gates.entries()) {
    const targetGate = target.gates[index];
    if (!isRecord(gate) || !isSequence(gate.scopeOwners) || !isSequence(targetGate?.scopeOwners)) {
      throw new TypeError(`Configuration field testingSystem.gates.${index}.scopeOwners must remain a YAML sequence.`);
    }
    const expectedGate = { ...gate, scopeOwners: [...gate.scopeOwners] };
    if (!expectedGate.scopeOwners.includes(owner)) expectedGate.scopeOwners.push(owner);
    if (canonicalJson(targetGate) !== canonicalJson(expectedGate)) {
      throw new Error(`Configuration update contains an unreviewed change to testingSystem.gates.${index}. Recompute the plan.`);
    }
    appendReviewedSequence(document, ["testingSystem", "gates", index, "scopeOwners"], targetGate.scopeOwners, owner);
  }
}

function setTargetConfiguration(document: ConfigDocument, plan: ChangePlan) {
  const documentAuthored = hasAuthoredArchitecture(document.toJS());
  const desired = plan.targetContract;
  const planAuthored = hasAuthoredArchitecture(desired) || isArchitectureDefaultsConfig(desired);
  const targetContract = planAuthored ? desired : documentAuthored ? authorRepositoryConfiguration(desired) : desired;
  if (plan.monorepoChange?.apiVersion === "monoatlas.monorepo-change/v1") {
    for (const projectedKeys of plan.monorepoChange.configurationPaths) {
      const keys = documentAuthored && !planAuthored ? authoredConfigurationPath(projectedKeys) : projectedKeys;
      if (!isSequence(keys) || !keys.length || keys.some((key) => typeof key !== "string" || ["__proto__", "constructor", "prototype"].includes(key))) throw new TypeError("Invalid reviewed configuration path.");
      let value: unknown = targetContract;
      for (const key of keys) value = (value as Record<string, unknown> | undefined)?.[key];
      if (value === undefined) document.deleteIn(keys);
      else document.setIn(keys, value);
    }
    return;
  }
  if (plan.change.kind === "add-package") {
    if (!plan.change.workspaceId || !plan.change.packageId) throw new TypeError("Package and workspace IDs are required.");
    const tooling = plan.targetContract.tooling as Contract["tooling"] & PackageTooling;
    document.setIn(["workspaces", plan.change.workspaceId], targetContract.workspaces[plan.change.workspaceId]);
    document.setIn(["packages", plan.change.packageId], targetContract.packages[plan.change.packageId]);
    const tsconfigPath = `${plan.change.root}/tsconfig.json`;
    appendReviewedSequence(document, ["tooling", "typescript", "projects"],
      tooling.typescript.projects, tsconfigPath);
    appendReviewedSequence(document, ["tooling", "typescript", "manifest"],
      tooling.typescript.manifest, `${plan.change.root}/src/**/*.ts`);
    appendReviewedSequence(document, ["tooling", "tools", "typecheck", "projects"],
      tooling.tools.typecheck.projects, tsconfigPath);
    appendPackageTestingScope(document, plan.targetContract, plan.change.packageId);
    return;
  }
  throw new TypeError("Configuration updates require reviewed repository model paths.");
}

function renderTestingConfiguration(source: string, contents: unknown, value: unknown) {
  if (!isMap(contents) || !contents.range) throw new TypeError("Testing configuration requires a YAML mapping.");
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const indentAt = (offset: number) => source.slice(source.lastIndexOf("\n", offset - 1) + 1, offset).match(/^ */)?.[0] ?? "";
  const existing = contents.get("testingSystem", true);
  const [start, end] = isNode(existing) ? existing.range ?? [] : [];
  if (start !== undefined) {
    if (isMap(existing) && !existing.flow) {
      const indent = indentAt(start);
      const section = stringify(value, { lineWidth: 0, blockQuote: false }).trimEnd().replaceAll("\n", newline + indent);
      const trailing = source.slice(start, end).endsWith("\n") ? newline : "";
      return source.slice(0, start) + section + trailing + source.slice(end);
    }
    const separator = source[start - 1] === ":" && !contents.flow ? " " : "";
    return source.slice(0, start) + separator + JSON.stringify(value) + source.slice(end);
  }
  if (contents.flow) {
    const offset = contents.range[0] + 1;
    const comma = contents.items.length > 0 ? "," : "";
    return source.slice(0, offset) + '"testingSystem":' + JSON.stringify(value) + comma + source.slice(offset);
  }
  const offset = contents.range[1];
  const prefix = source.slice(0, offset);
  const indent = indentAt(contents.range[0]);
  const section = indent + stringify({ testingSystem: value }, { lineWidth: 0, blockQuote: false }).trimEnd()
    .replaceAll("\n", newline + indent);
  return prefix + (prefix.endsWith("\n") ? "" : newline) + section + newline + source.slice(offset);
}

function renderTargetConfiguration(source: string, document: ConfigDocument, plan: ChangePlan) {
  const paths = plan.monorepoChange?.configurationPaths;
  const testingOnly = ["configure-testing-system", "migrate-testing-system"].includes(plan.change.kind) && paths && paths.length > 0 &&
    paths.every((keys) => keys[0] === "testingSystem");
  const localUpdate = testingOnly ? renderTestingConfiguration(source, document.contents, plan.targetContract.testingSystem) : null;
  setTargetConfiguration(document, plan);
  const expected = hasAuthoredArchitecture(plan.targetContract) || isArchitectureDefaultsConfig(plan.targetContract) ? plan.targetContract
    : hasAuthoredArchitecture(document.toJS()) ? authorRepositoryConfiguration(plan.targetContract) : plan.targetContract;
  if (testingOnly && canonicalJson(document.toJS()) !== canonicalJson(expected)) throw new Error(outsideConfigurationScope);
  return localUpdate ?? document.toString();
}

function configurationMatches(source: string, target: Contract) {
  const document = parseDocument(source);
  if (document.errors.length) return false;
  const current: unknown = document.toJS();
  const expected = hasAuthoredArchitecture(target) || isArchitectureDefaultsConfig(target) ? target
    : hasAuthoredArchitecture(current) ? authorRepositoryConfiguration(target) : target;
  return canonicalJson(current) === canonicalJson(expected);
}

function baselineFile(root: string, relative: string) {
  assertSafeWriteTargets(root, [relative]);
  const target = path.join(root, relative);
  const noFollow = fs.constants.O_NOFOLLOW ?? 0;
  const descriptor = fs.openSync(target, fs.constants.O_RDONLY | noFollow);
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile()) throw new Error(`Planned source is not a regular file: ${relative}`);
    const bytes = fs.readFileSync(descriptor);
    const contents = bytes.toString("utf8");
    if (!Buffer.from(contents, "utf8").equals(bytes)) throw new Error(`Planned source is not valid UTF-8: ${relative}`);
    return { contents, fingerprint: contentFingerprint(bytes), mode: stat.mode & 0o7777,
      identity: { dev: stat.dev, ino: stat.ino } };
  } finally { fs.closeSync(descriptor); }
}

function assertConfigurationBaseline(root: string, plan: ChangePlan, replacements: Map<string, string | null>) {
  const sources = new Map(replacements);
  const readSource = (file: string) => {
    if (sources.has(file)) return sources.get(file) ?? undefined;
    assertSafeWriteTargets(root, [file]);
    const source = baselineFile(root, file).contents;
    sources.set(file, source);
    return source;
  };
  const expectedFiles = (plan.preconditions ?? []).filter(({ path: file }) =>
    file === CONFIG_FILE_NAME || isConfigFragmentPath(file));
  for (const expected of expectedFiles) {
    if (expected.kind === "missing") {
      const absent = sources.has(expected.path) ? sources.get(expected.path) === null : observeChangePath(root, expected.path).kind === "missing";
      if (!absent) throw new Error(`Configuration destination is no longer absent: ${expected.path}.`);
      sources.set(expected.path, null);
      continue;
    }
    const source = readSource(expected.path);
    if (typeof source !== "string" || contentFingerprint(source) !== expected.fingerprint) {
      throw new Error(`Configuration source changed: ${expected.path}. Preserve it and recompute the plan.`);
    }
  }
  const assembled = readConfigurationFiles(readSource, { root });
  if (contentFingerprint(canonicalJson(assembled.parsed)) !== plan.fingerprints.configuration) {
    throw new Error("Configuration baseline differs from the reviewed plan. Recompute and review the plan.");
  }
  return assembled;
}

function assertFastifyRouteInputs(root: string, plan: ChangePlan) {
  if (plan.change?.kind !== "configure-fastify-routes") return;
  for (const input of plan.monorepoChange?.inspectionInputs ?? []) {
    if (typeof input?.path !== "string" || !/^sha256:[a-f0-9]{64}$/.test(input.fingerprint ?? "")) {
      throw new Error("Fastify route plan has an invalid source precondition. Recompute and review the plan.");
    }
    assertSafeWriteTargets(root, [input.path]);
    const current = observeChangePath(root, input.path);
    if (current.kind !== "file" || current.fingerprint !== input.fingerprint) {
      throw new Error(`Fastify route evidence changed before writing: ${input.path}. Preserve it and recompute the plan.`);
    }
  }
}

function reviewedConfigurationWrites(baseline: ReturnType<typeof assertConfigurationBaseline>, plan: ChangePlan) {
  return patchConfigurationFiles(baseline, plan.targetContract, plan.change.kind === "migrate-testing-system" ? "testingSystem" : undefined);
}

export function makeSteps(root: string, plan: ChangePlan): JournalStep[] {
  assertFastifyRouteInputs(root, plan);
  const baselines = new Map<string, ReturnType<typeof baselineFile>>();
  const baseline = (relative: string, expectedFingerprint?: string) => {
    if (!baselines.has(relative)) baselines.set(relative, baselineFile(root, relative));
    const value = baselines.get(relative)!;
    if (expectedFingerprint && value.fingerprint !== expectedFingerprint) {
      throw new Error(`Source changed before writing: ${relative}. Preserve it and recompute the plan.`);
    }
    return value;
  };
  const splitOperation = plan.operations.find((operation) =>
    operation.kind === "update-config" && Array.isArray(operation.configurationFiles));
  const splitWrites = splitOperation
    ? reviewedConfigurationWrites(assertConfigurationBaseline(root, plan, new Map()), plan)
    : [];
  const splitWritesByPath = new Map(splitWrites.map((write) => [write.path, write]));
  const splitFiles = new Map((splitOperation?.configurationFiles ?? []).map((entry) => [entry.path, entry]));
  const sourceId = (source: string | null) => source === null ? null : contentFingerprint(source);
  if (splitOperation && (splitWrites.length !== splitFiles.size || splitWrites.some((write) => {
    const descriptor = splitFiles.get(write.path);
    return !descriptor || sourceId(write.expected) !== descriptor.sourceFingerprint ||
      (write.contents === null) !== (descriptor.remove === true);
  }))) throw new Error(outsideConfigurationScope);

  return expandOperations(plan).map<JournalStep>((operation) => {
    if (operation.kind === "create-directory") return { ...operation, before: null, state: "pending" };
    if (operation.logicalPath) {
      const write = splitWritesByPath.get(operation.path);
      if (!write) throw new Error(`Unreviewed configuration operation on ${operation.path}.`);
      if (operation.kind === "create-file") return { ...operation, before: null, after: write.contents, state: "pending" };
      const original = baseline(operation.path, operation.sourceFingerprint);
      return { ...operation, before: original.contents, after: write.contents, sourceFingerprint: original.fingerprint,
        mode: original.mode, beforeIdentity: original.identity, state: "pending" };
    }
    if (operation.kind === "update-config") {
      const { contents: before, mode, identity: beforeIdentity } = baseline(CONFIG_FILE_NAME);
      const document = parseDocument(before);
      const after = renderTargetConfiguration(before, document, plan);
      if (!configurationMatches(after, plan.targetContract)) {
        throw new Error(outsideConfigurationScope);
      }
      return { kind: operation.kind, path: operation.path, before, after, mode, beforeIdentity, state: "pending" };
    }
    if (operation.beforePath) {
      const original = baseline(operation.beforePath, operation.sourceFingerprint);
      return { kind: operation.kind, path: operation.path, before: operation.kind === "remove-file" || operation.kind === "update-file" ? original.contents : null,
        after: operation.after, sourceFingerprint: operation.sourceFingerprint, mode: original.mode,
        beforeIdentity: original.identity, ...(operation.moveSource ? { moveSource: operation.moveSource } : {}), state: "pending" };
    }
    return { ...operation, before: null, state: "pending" };
  });
}

export function assertJournal(root: string, plan: ChangePlan, state: JournalState): void {
  if (canonicalJson(state.journal.plan) !== canonicalJson(plan) || plan.root !== root) throw new Error("Journal belongs to a different plan or repository.");
  const operations = expandOperations(plan);
  if (operations.length !== state.journal.steps.length) throw new Error("Journal operations differ from the reviewed plan.");
  const splitConfiguration = plan.operations.some((operation) =>
    operation.kind === "update-config" && Array.isArray(operation.configurationFiles));
  let expectedConfigurationWrites = null;
  if (splitConfiguration) {
    const replacements = new Map(state.journal.steps.filter((step) => step.kind === "update-config" || step.logicalPath)
      .map((step) => [step.path, step.before]));
    const baseline = assertConfigurationBaseline(root, plan, replacements);
    expectedConfigurationWrites = new Map(reviewedConfigurationWrites(baseline, plan)
      .map(({ path: file, contents, expected }) => [file, { contents, expected }]));
  } else if (plan.preconditions?.some(({ path: file }) => isConfigFragmentPath(file))) {
    const replacements = new Map(state.journal.steps.filter((step) => step.kind === "update-config" || step.logicalPath)
      .map((step) => [step.path, step.before]));
    assertConfigurationBaseline(root, plan, replacements);
  }
  const assertStepContents = (op: (typeof operations)[number], step: (typeof state.journal.steps)[number]) => {
  if (op.logicalPath) {
    const expected = expectedConfigurationWrites?.get(step.path);
    if (!expected || step.before !== expected.expected || step.after !== expected.contents ||
        typeof step.before === "string" && (contentFingerprint(step.before) !== op.sourceFingerprint ||
          step.beforeIdentity?.dev === undefined || step.beforeIdentity.ino === undefined || !Number.isInteger(step.mode))) {
      throw new Error("Journal configuration fragment differs from the reviewed plan.");
    }
  } else if (op.kind === "update-config") {
    if (typeof step.before !== "string" || typeof step.after !== "string") throw new Error("Journal configuration contents are missing.");
    const document = parseDocument(step.before);
    assertConfigurationBaseline(root, plan, new Map([[CONFIG_FILE_NAME, step.before]]));
    const expected = renderTargetConfiguration(step.before, document, plan);
    // Existing journals may contain the former whole-document rendering.
    if ((step.after !== expected && step.after !== document.toString()) || !configurationMatches(step.after, plan.targetContract)) {
      throw new Error("Journal configuration output differs from the plan.");
    }
  } else if (["update-file", "remove-file"].includes(op.kind)) {
    if (typeof step.before !== "string" || contentFingerprint(step.before) !== op.sourceFingerprint || step.beforeIdentity?.dev === undefined ||
        step.beforeIdentity?.ino === undefined || step.mode === undefined || !Number.isInteger(step.mode) || step.mode < 0 || step.mode > 0o7777) {
      throw new Error("Journal source baseline differs from the reviewed plan.");
    }
  } else if (step.before !== null) throw new Error("Journal contents differ from the plan.");
  };
  const assertJournalSteps = () => {
    for (const [index, step] of state.journal.steps.entries()) {
      const op = operations[index];
      if (op.path !== step.path || op.kind !== step.kind || op.logicalPath !== step.logicalPath || !["pending", "intent", "done", "reverted"].includes(step.state) ||
          (op.kind !== "update-config" && !op.logicalPath && step.after !== op.after) || (op.moveSource && step.moveSource !== op.moveSource) ||
          (op.sourceFingerprint && step.sourceFingerprint !== op.sourceFingerprint)) throw new Error("Journal step differs from the reviewed plan.");
      if (step.stage && step.stage !== `.monoatlas/changes/${plan.id.slice(7)}-${index}.stage`) throw new Error("Invalid journal stage path.");
      if (step.restoreStage && (!["update-config", "update-file"].includes(step.kind) || step.restoreStage !== `${step.stage}.restore`)) throw new Error("Invalid journal restoration stage path.");
      assertStepContents(op, step);
      if (op.moveSource && (step.before !== null || step.beforeIdentity?.dev === undefined || step.beforeIdentity?.ino === undefined || !Number.isInteger(step.mode))) {
        throw new Error("Journal move destination lost its source identity or mode.");
      }
      if (op.kind === "remove-file" && !["pending", "reverted"].includes(step.state) &&
          (!step.stage || step.identity?.dev !== step.beforeIdentity?.dev || step.identity?.ino !== step.beforeIdentity?.ino)) {
        throw new Error("Journal source removal lost its recorded inode ownership.");
      }
    }
  };
  assertJournalSteps();
  for (const [index, operation] of operations.entries()) {
    if (!operation.moveSource) continue;
    const removalIndex = operations.findIndex((candidate) => candidate.kind === "remove-file" && candidate.path === operation.moveSource);
    const destination = state.journal.steps[index];
    const source = state.journal.steps[removalIndex];
    if (removalIndex < 0 || destination.sourceFingerprint !== source.sourceFingerprint || destination.mode !== source.mode ||
        canonicalJson(destination.beforeIdentity) !== canonicalJson(source.beforeIdentity)) {
      throw new Error("Journal move destination and source do not preserve the same original file identity and mode.");
    }
  }
}

export function outputStateIssues(root: string, state: JournalState): { code: string; path: string; message: string; }[] {
  const issues = [];
  for (const step of state.journal.steps) {
    const observed = observeChangePath(root, step.path);
    const expected = step.kind === "create-directory" ? "directory" : step.kind === "remove-file" ? "missing" : "file";
    const modeChanged = expected === "file" && step.mode !== undefined && observed.kind === "file" &&
      (fs.lstatSync(path.join(root, step.path)).mode & 0o7777) !== step.mode;
    if (observed.kind !== expected || (expected === "file" && (typeof step.after !== "string" || observed.fingerprint !== contentFingerprint(step.after))) || modeChanged) {
      issues.push({ code: "applied-state-changed", path: step.path, message: "Previously applied output has changed. Preserve subsequent work; do not recreate it by applying the old plan." });
    }
  }
  issues.push(...unchangedInheritedConfiguration(root, state));
  if (!issues.length && isArchitectureDefaultsConfig(state.journal.plan.targetContract)) {
    try {
      const loaded = loadConfigurationFiles(root);
      if (canonicalJson(loaded.authored) !== canonicalJson(state.journal.plan.targetContract)) throw new Error("The authored configuration differs from the reviewed result.");
    } catch (error) {
      issues.push({ code: "configuration-result", path: CONFIG_FILE_NAME, message: (error as Error).message });
    }
  }
  return issues;
}

export function unchangedInheritedConfiguration(root: string, state: JournalState): { code: string; path: string; message: string; }[] {
  const hasSplitConfiguration = state.journal.plan.operations.some((operation) =>
    operation.kind === "update-config" && Array.isArray(operation.configurationFiles)) ||
    state.journal.plan.preconditions?.some(({ path: file }) => isConfigFragmentPath(file));
  // Guide-only migrations inherit the projected model fingerprint even with a single authored file.
  if (hasSplitConfiguration || state.journal.plan.change.kind === "migrate-testing-system" &&
      !state.journal.steps.some((step) => step.kind === "update-config")) {
    try {
      const replacements = new Map(state.journal.steps.filter((step) => step.kind === "update-config" || step.logicalPath)
        .map((step) => [step.path, step.before]));
      assertConfigurationBaseline(root, state.journal.plan, replacements);
      return [];
    } catch (error) {
      return [{ code: "configuration-changed", path: hasSplitConfiguration ? `${CONFIG_DIRECTORY}/` : CONFIG_FILE_NAME, message: `Configuration changed after planning. Preserve it and recompute the plan. ${(error instanceof Error ? error.message : String(error))}` }];
    }
  }
  if (state.journal.steps.some((step) => step.kind === "update-config")) return [];
  const current = observeChangePath(root, CONFIG_FILE_NAME);
  if (current.kind !== "file" || contentFingerprint(canonicalJson(parseDocument(fs.readFileSync(path.join(root, CONFIG_FILE_NAME), "utf8")).toJS())) !== state.journal.plan.fingerprints.configuration) {
    return [{ code: "configuration-changed", path: CONFIG_FILE_NAME, message: "The inherited configuration changed after this plan was applied. Preserve subsequent choices and reconcile the pending change before recovery or verification." }];
  }
  return [];
}
