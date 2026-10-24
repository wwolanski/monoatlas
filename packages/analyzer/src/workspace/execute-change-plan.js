import fs from "node:fs";
import path from "node:path";
import { parseDocument } from "yaml";
import { canonicalJson } from "#src/domain/architecture/canonical-json.js";
import { contentFingerprint, observeChangePath } from "#src/repository/change-observation.js";
import { resolveClientTesting } from "#src/domain/architecture/client-testing.js";
import { resolveApplicationPaths, resolveClientApplication } from "#src/domain/architecture/applications.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";
import { validateRepositoryChangePlan } from "#src/workspace/plan-repository-change.js";
import { assertSafeWriteTargets } from "#src/workspace/safe-write.js";
import { acquireChangeExecutionLock } from "#src/workspace/change-execution-lock.js";
import {
  readChangeJournals, startChangeJournal, saveChangeJournal, finishChangeJournal,
  commitChangeStep, cleanupChangeStages, rollbackChangeJournal,
} from "#src/workspace/change-journal.js";

const configPath = ".repoatlas/config.yaml";
const inside = (parent, target) => target === parent || target.startsWith(`${parent}/`);
const issue = (code, message) => ({ code, message });
const requiresWorkResult = (result, plan) => {
  result.ok = true;
  result.status = "requires-work";
  result.verification = { status: "not-run", reason: "The plan still has semantic integration tasks.", tasks: plan.tasks };
  return result;
};

function setTargetConfiguration(document, plan) {
  if (plan.change.kind === "configure-tests") {
    const applicationId = plan.change.scope.application;
    document.setIn(["applications", applicationId, "testing"], plan.targetContract.applications[applicationId].testing);
    return;
  }
  if (plan.scope.kind === "repository") {
    const current = document.toJS().architecture;
    for (const field of ["decisions", "extensions"]) {
      const next = plan.targetContract.architecture[field];
      if (next === undefined) document.deleteIn(["architecture", field]);
      else if (current[field] === undefined) document.setIn(["architecture", field], next);
      else for (const key of new Set([...Object.keys(current[field]), ...Object.keys(next)])) {
        if (!Object.hasOwn(next, key)) document.deleteIn(["architecture", field, key]);
        else if (current[field][key] !== next[key]) document.setIn(["architecture", field, key], next[key]);
      }
    }
  } else document.setIn(["architecture", "features", plan.scope.feature], plan.targetContract.architecture.features[plan.scope.feature]);
  const targetExamples = plan.targetContract.scaffolding?.selection?.examples;
  if (targetExamples) document.setIn(["scaffolding", "selection", "examples"], targetExamples);
}

function eligible(plan) {
  const { id, ...body } = plan ?? {};
  if (plan?.apiVersion !== "repoatlas.change-plan/v1") return [issue("unsupported-plan-version", "Expected repoatlas.change-plan/v1; recompute and review the plan.")];
  if (id !== contentFingerprint(canonicalJson(body))) return [issue("plan-modified", "Plan contents differ from its identifier; recompute and review the plan.")];
  if (!["add-feature", "organize-api", "configure-library", "configure-state", "configure-tests"].includes(plan.change?.kind)) return [issue("unsupported-application", "This executor supports reviewed feature, API organization, state, library, and client testing plans.")];
  if (plan.change.kind === "organize-api" && !plan.operations?.some((op) => op.kind === "move-file")) {
    return [issue("unsupported-application", "This API organization plan has no explicit file moves. Review and resolve its manual tasks before applying it.")];
  }
  if (plan.policies?.controls?.length || plan.policies?.requiresSeparateReview || Object.keys(plan.change.policy ?? {}).length) {
    return [issue("policy-review-required", "Apply does not change rule or provider controls. Review policy changes separately with the repository owner.")];
  }
  const requiresWork = plan.status === "requires-work" && (
    plan.libraryIntegration?.apiVersion === "repoatlas.library-change/v1" && ["configure-library", "add-feature"].includes(plan.change.kind) ||
    plan.stateChange?.apiVersion === "repoatlas.state-change/v1" && ["configure-state", "add-feature"].includes(plan.change.kind) ||
    plan.change.kind === "configure-tests" && Boolean(plan.clientTesting));
  if ((!requiresWork && (plan.status !== "reviewable" || plan.tasks?.length)) || plan.blockers?.length) {
    return [issue("plan-not-automatic", "Resolve the plan's blockers and manual tasks, then recompute and review it.")];
  }
  if (!Array.isArray(plan.operations) || !plan.operations.length) return [issue("unsupported-operation", "The plan must contain explicit automatic operations.")];

  const migration = plan.change.kind === "organize-api";
  const libraryChange = requiresWork && Boolean(plan.libraryIntegration);
  const preconditions = new Map((Array.isArray(plan.preconditions) ? plan.preconditions : [])
    .filter((entry) => entry && typeof entry.path === "string").map((entry) => [entry.path, entry]));
  const outputs = new Set();
  const sources = new Set();
  const directories = new Set();
  let clientTesting = null;
  if (plan.change.kind === "configure-tests") {
    try {
      const application = resolveClientApplication(plan.targetContract.applications);
      const paths = resolveApplicationPaths(plan.targetContract.applications, plan.targetContract.paths, { allowResolved: true });
      clientTesting = resolveClientTesting(paths, application.testing);
      if (application.id !== plan.change.scope.application || plan.scope.kind !== "application" ||
          plan.scope.application !== application.id || plan.scope.module !== "tests" || plan.scope.path !== clientTesting.root) {
        return [issue("unsupported-operation", "Client testing operations must stay within the selected application's resolved test root.")];
      }
    } catch (error) {
      return [issue("unsupported-operation", `The client testing target is invalid: ${error.message}`)];
    }
  }
  for (const op of plan.operations) {
    if (op.automatic !== true) return [issue("unsupported-operation", "Every operation must be explicitly marked automatic before it can be applied.")];
    const activatedRepositoryRequirement = ["add-feature", "configure-library"].includes(plan.change.kind) &&
      op.reason?.code === "activated-repository-requirement" && plan.repositoryRequirements?.some((entry) =>
        entry.owner === "repository" && entry.required && entry.path === op.path &&
        (op.kind === "create-directory" ? entry.kind === "directory" :
          op.kind === "create-file" && entry.kind === "file" && entry.content === op.contents));
    if (op.kind === "update-config") {
      if (op.path !== configPath) return [issue("unsupported-operation", "Configuration operations may only update .repoatlas/config.yaml.")];
      continue;
    }
    if (op.kind === "create-directory") {
      if (clientTesting && op.path !== clientTesting.root) return [issue("unsupported-operation", "Client testing may create only its resolved test root directory.")];
      const integrationStructure = libraryChange && op.reason?.code === "library-integration-structure" &&
        plan.libraryIntegration.requiredStructures.after.some((entry) => entry.nodeId === op.libraryIntegrationNodeId && inside(op.path, entry.path));
      if (!inside(plan.scope.path, op.path) && !integrationStructure && !activatedRepositoryRequirement) return [issue("unsupported-operation", "Created directories must stay inside the planned feature or a declared repository requirement activated by this change.")];
      if (directories.has(op.path)) return [issue("unsupported-operation", "The plan contains duplicate directory operations.")];
      directories.add(op.path);
      continue;
    }
    if (!migration && op.kind === "create-file") {
      const allowedClientTestingFile = clientTesting && (op.path === "vitest.config.js" || op.path === clientTesting.setupFile);
      if (clientTesting && (!allowedClientTestingFile || op.reason?.code !== "client-testing-seed")) {
        return [issue("unsupported-operation", "Client testing may create only its reviewed Vitest configuration and setup files.")];
      }
      if ((!inside(plan.scope.path, op.path) && !allowedClientTestingFile && !activatedRepositoryRequirement) || typeof op.contents !== "string" || op.contentFingerprint !== contentFingerprint(op.contents)) {
        return [issue("unsupported-operation", "Created files must match their reviewed contents and stay inside the planned feature boundary.")];
      }
      if (outputs.has(op.path)) return [issue("unsupported-operation", "The plan contains conflicting writes to one path.")];
      outputs.add(op.path);
      continue;
    }
    if (migration && op.kind === "move-file") {
      const source = op.path;
      const destination = op.to;
      const precondition = preconditions.get(source);
      if (!inside(plan.scope.path, source) || !inside(plan.scope.path, destination) || source === destination ||
          typeof op.contents !== "string" || op.contentFingerprint !== contentFingerprint(op.contents) ||
          !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") ||
          precondition?.kind !== "file" || precondition.fingerprint !== op.sourceFingerprint) {
        return [issue("unsupported-operation", "API moves must stay inside the planned boundary and include matching source and destination contents fingerprints.")];
      }
      if (outputs.has(destination) || sources.has(source)) return [issue("unsupported-operation", "The plan contains conflicting file moves or writes.")];
      outputs.add(destination);
      sources.add(source);
      continue;
    }
    if (migration && op.kind === "update-file") {
      const precondition = preconditions.get(op.path);
      if (op.path === configPath || typeof op.contents !== "string" || op.contentFingerprint !== contentFingerprint(op.contents) ||
          !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") ||
          precondition?.kind !== "file" || precondition.fingerprint !== op.sourceFingerprint) {
        return [issue("unsupported-operation", "Importer updates must include contents and a matching fingerprint for the existing file.")];
      }
      if (outputs.has(op.path) || sources.has(op.path)) return [issue("unsupported-operation", "The plan contains conflicting file updates or moves.")];
      outputs.add(op.path);
      continue;
    }
    if (libraryChange && op.kind === "update-file") {
      const precondition = preconditions.get(op.path);
      const manifest = plan.libraryIntegration.manifests?.find((entry) => entry.path === op.path && entry.update);
      if (!manifest || !op.path.endsWith("package.json") || op.reason?.code !== "library-package-declarations" ||
          typeof op.contents !== "string" || op.contentFingerprint !== contentFingerprint(op.contents) ||
          !/^sha256:[a-f0-9]{64}$/.test(op.sourceFingerprint ?? "") ||
          precondition?.kind !== "file" || precondition.fingerprint !== op.sourceFingerprint) {
        return [issue("unsupported-operation", "Library manifest updates must be catalog-planned package.json declarations with matching contents and source fingerprints.")];
      }
      if (outputs.has(op.path) || sources.has(op.path)) return [issue("unsupported-operation", "The plan contains conflicting file updates or moves.")];
      outputs.add(op.path);
      continue;
    }
    return [issue("unsupported-operation", "This plan contains an operation the reviewed executor does not support.")];
  }
  if (migration && [...outputs].some((target) => sources.has(target))) {
    return [issue("unsupported-operation", "A moved file cannot also be a destination or importer update in the same plan.")];
  }
  return [];
}

function expandOperations(plan) {
  const directories = [];
  const writes = [];
  const removals = [];
  const configurations = [];
  for (const op of plan.operations) {
    if (op.kind === "create-directory") directories.push({ kind: op.kind, path: op.path, before: null, after: null });
    else if (op.kind === "create-file") writes.push({ kind: op.kind, path: op.path, before: null, after: op.contents });
    else if (op.kind === "update-file") writes.push({ kind: op.kind, path: op.path, beforePath: op.path, after: op.contents, sourceFingerprint: op.sourceFingerprint });
    else if (op.kind === "move-file") {
      writes.push({ kind: "create-file", path: op.to, before: null, after: op.contents, beforePath: op.path,
        sourceFingerprint: op.sourceFingerprint, moveSource: op.path });
      removals.push({ kind: "remove-file", path: op.path, beforePath: op.path, after: null, sourceFingerprint: op.sourceFingerprint });
    } else if (op.kind === "update-config") configurations.push({ kind: op.kind, path: op.path });
  }
  directories.sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
  return [...directories, ...writes, ...removals, ...configurations];
}

function baselineFile(root, relative) {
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

function makeSteps(root, plan) {
  const baselines = new Map();
  const baseline = (relative, expectedFingerprint) => {
    if (!baselines.has(relative)) baselines.set(relative, baselineFile(root, relative));
    const value = baselines.get(relative);
    if (expectedFingerprint && value.fingerprint !== expectedFingerprint) {
      throw new Error(`Source changed before writing: ${relative}. Preserve it and recompute the plan.`);
    }
    return value;
  };
  return expandOperations(plan).map((operation) => {
    if (operation.kind === "create-directory") return { ...operation, state: "pending" };
    if (operation.kind === "update-config") {
      const target = path.join(root, configPath);
      const before = fs.readFileSync(target, "utf8");
      const document = parseDocument(before);
      setTargetConfiguration(document, plan);
      const after = document.toString();
      if (canonicalJson(parseDocument(after).toJS()) !== canonicalJson(plan.targetContract)) {
        throw new Error("Configuration update would change fields outside the selected plan scope. Recompute the plan.");
      }
      const stat = fs.statSync(target);
      return { kind: operation.kind, path: operation.path, before, after, mode: stat.mode & 0o7777,
        beforeIdentity: { dev: stat.dev, ino: stat.ino }, state: "pending" };
    }
    if (operation.beforePath) {
      const original = baseline(operation.beforePath, operation.sourceFingerprint);
      return { kind: operation.kind, path: operation.path, before: operation.kind === "remove-file" || operation.kind === "update-file" ? original.contents : null,
        after: operation.after, sourceFingerprint: operation.sourceFingerprint, mode: original.mode,
        beforeIdentity: original.identity, ...(operation.moveSource ? { moveSource: operation.moveSource } : {}), state: "pending" };
    }
    return { kind: operation.kind, path: operation.path, before: null, after: operation.after, state: "pending" };
  });
}

function assertJournal(root, plan, state) {
  if (canonicalJson(state.journal.plan) !== canonicalJson(plan) || plan.root !== root) throw new Error("Journal belongs to a different plan or repository.");
  const operations = expandOperations(plan);
  if (operations.length !== state.journal.steps.length) throw new Error("Journal operations differ from the reviewed plan.");
  for (const [index, step] of state.journal.steps.entries()) {
    const op = operations[index];
    if (op.path !== step.path || op.kind !== step.kind || !["pending", "intent", "done", "reverted"].includes(step.state) ||
        (op.kind !== "update-config" && step.after !== op.after) || (op.moveSource && step.moveSource !== op.moveSource) ||
        (op.sourceFingerprint && step.sourceFingerprint !== op.sourceFingerprint)) throw new Error("Journal step differs from the reviewed plan.");
    if (step.stage && step.stage !== `.repoatlas/changes/${plan.id.slice(7)}-${index}.stage`) throw new Error("Invalid journal stage path.");
    if (step.restoreStage && (!["update-config", "update-file"].includes(step.kind) || step.restoreStage !== `${step.stage}.restore`)) throw new Error("Invalid journal restoration stage path.");
    if (op.kind === "update-config") {
      const document = parseDocument(step.before);
      if (contentFingerprint(canonicalJson(document.toJS())) !== plan.fingerprints.configuration) throw new Error("Journal configuration baseline differs from the plan.");
      setTargetConfiguration(document, plan);
      if (step.after !== document.toString() || canonicalJson(parseDocument(step.after).toJS()) !== canonicalJson(plan.targetContract)) throw new Error("Journal configuration output differs from the plan.");
    } else if (["update-file", "remove-file"].includes(op.kind)) {
      if (typeof step.before !== "string" || contentFingerprint(step.before) !== op.sourceFingerprint || step.beforeIdentity?.dev === undefined ||
          step.beforeIdentity?.ino === undefined || !Number.isInteger(step.mode) || step.mode < 0 || step.mode > 0o7777) {
        throw new Error("Journal source baseline differs from the reviewed plan.");
      }
    } else if (step.before !== null) throw new Error("Journal contents differ from the plan.");
    if (op.moveSource && (step.before !== null || step.beforeIdentity?.dev === undefined || step.beforeIdentity?.ino === undefined || !Number.isInteger(step.mode))) {
      throw new Error("Journal move destination lost its source identity or mode.");
    }
    if (op.kind === "remove-file" && !["pending", "reverted"].includes(step.state) &&
        (!step.stage || step.identity?.dev !== step.beforeIdentity?.dev || step.identity?.ino !== step.beforeIdentity?.ino)) {
      throw new Error("Journal source removal lost its recorded inode ownership.");
    }
  }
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

function outputStateIssues(root, state) {
  const issues = [];
  for (const step of state.journal.steps) {
    const observed = observeChangePath(root, step.path);
    const expected = step.kind === "create-directory" ? "directory" : step.kind === "remove-file" ? "missing" : "file";
    const modeChanged = expected === "file" && step.mode !== undefined && observed.kind === "file" &&
      (fs.lstatSync(path.join(root, step.path)).mode & 0o7777) !== step.mode;
    if (observed.kind !== expected || (expected === "file" && observed.fingerprint !== contentFingerprint(step.after)) || modeChanged) {
      issues.push({ code: "applied-state-changed", path: step.path, message: "Previously applied output has changed. Preserve subsequent work; do not recreate it by applying the old plan." });
    }
  }
  issues.push(...unchangedInheritedConfiguration(root, state));
  return issues;
}

function unchangedInheritedConfiguration(root, state) {
  if (state.journal.steps.some((step) => step.kind === "update-config")) return [];
  const current = observeChangePath(root, configPath);
  if (current.kind !== "file" || contentFingerprint(canonicalJson(parseDocument(fs.readFileSync(path.join(root, configPath), "utf8")).toJS())) !== state.journal.plan.fingerprints.configuration) {
    return [{ code: "configuration-changed", path: configPath, message: "The inherited configuration changed after this plan was applied. Preserve subsequent choices and reconcile the pending change before recovery or verification." }];
  }
  return [];
}

/** Internal workspace engine: analysis supplies the verifier so dependencies point inward. */
export async function executeRepositoryChangePlan({ root = process.cwd(), plan, dryRun = false, verify }) {
  if (typeof dryRun !== "boolean") throw new TypeError("dryRun must be a boolean.");
  const repositoryRoot = resolveRepositoryRoot(root);
  const result = { apiVersion: "repoatlas.plan-application/v1", ok: false, status: "rejected", root: repositoryRoot,
    planId: plan?.id, dryRun, issues: [], verification: { status: "not-run" } };
  result.issues = eligible(plan);
  if (result.issues.length) return result;
  let state;
  let lock;
  try {
    lock = acquireChangeExecutionLock(repositoryRoot, { dryRun });
    lock.assertOwned();
  } catch (error) {
    result.issues = [issue(error.code ?? "change-in-progress", error.message)];
    return result;
  }
  try {
    // safe-write also checks repository ancestors; inspection alone permits an opened root alias.
    assertSafeWriteTargets(repositoryRoot, [configPath]);
    const journals = readChangeJournals(repositoryRoot, plan);
    result.journal = journals.active;
    if (journals.pending && journals.pending.journal.plan.id !== plan.id) {
      result.issues = [issue("change-in-progress", "Another change has a pending journal. Verify or recover that plan before applying a new change.")];
      return result;
    }
    state = journals.pending ?? journals.completed;
    if (state) {
      assertJournal(repositoryRoot, plan, state);
      if (journals.completed) {
        assertJournal(repositoryRoot, plan, journals.completed);
        if (journals.pending) {
          if (state.journal.status !== "completed" || journals.completed.source !== state.source) throw new Error("Active and completed journals conflict; preserve both for review.");
          // Complete the previous commit before running a fresh check. A later
          // failing check must not reopen or rewrite a confirmed transaction.
          if (!dryRun) finishChangeJournal(repositoryRoot, state);
        }
        result.journal = journals.receipt;
      }
      if (!["completed", "verification-failed", "verifying"].includes(state.journal.status)) {
        result.status = "recovery-required";
        result.issues = [issue("interrupted-change", "The previous write was interrupted. Run recover-plan with this plan, then recompute and review before retrying.")];
        return result;
      }
      result.issues = outputStateIssues(repositoryRoot, state);
      if (result.issues.length) return result;
      result.alreadyApplied = true;
      if (dryRun) return { ...result, ok: true, status: "dry-run" };
      if (state.journal.status === "completed" && !journals.completed) {
        if (plan.status === "requires-work") {
          lock.assertOwned();
          cleanupChangeStages(repositoryRoot, state, { completed: true });
          lock.assertOwned();
          finishChangeJournal(repositoryRoot, state);
          return requiresWorkResult(result, plan);
        }
        cleanupChangeStages(repositoryRoot, state, { completed: true });
        finishChangeJournal(repositoryRoot, state);
        return { ...result, ok: true, status: "already-completed" };
      }
      // Completed receipts are immutable; verification can be repeated without writes.
      if (journals.completed) {
        if (plan.status === "requires-work") {
          result.ok = true;
          result.status = "requires-work";
          result.verification = { status: "not-run", reason: "The plan still has semantic integration tasks.", tasks: plan.tasks };
          return result;
        }
        await verifyResult(result, verify, repositoryRoot);
        lock.assertOwned();
        const drift = outputStateIssues(repositoryRoot, state);
        if (drift.length) { result.ok = false; result.status = "verification-failed"; result.issues.push(...drift); }
        return result;
      }
    } else {
      const validation = validateRepositoryChangePlan({ root: repositoryRoot, plan });
      if (!validation.valid) { result.issues = validation.issues; return result; }
      const steps = makeSteps(repositoryRoot, plan);
      for (const step of steps) assertSafeWriteTargets(repositoryRoot, [step.kind === "create-directory" ? `${step.path}/.repoatlas-probe` : step.path], { allowMissingParents: true });
      result.operations = plan.operations;
      if (dryRun) return { ...result, ok: true, status: "dry-run" };
      state = startChangeJournal(repositoryRoot, plan, steps);
      try {
        for (let index = 0; index < steps.length; index += 1) {
          lock.assertOwned();
          commitChangeStep(repositoryRoot, state, index);
        }
      } catch (error) {
        const conflicts = unchangedInheritedConfiguration(repositoryRoot, state);
        result.issues = [issue("write-failed", error.message), ...(conflicts.length ? conflicts : rollbackChangeJournal(repositoryRoot, state))];
        result.status = result.issues.length > 1 ? "recovery-required" : "rolled-back";
        return result;
      }
    }
    if (plan.status === "requires-work") {
      requiresWorkResult(result, plan);
      lock.assertOwned();
      state.journal.status = "completed";
      saveChangeJournal(repositoryRoot, state);
      lock.assertOwned();
      cleanupChangeStages(repositoryRoot, state, { completed: true });
      lock.assertOwned();
      finishChangeJournal(repositoryRoot, state);
      return result;
    }
    lock.assertOwned();
    state.journal.status = "verifying";
    saveChangeJournal(repositoryRoot, state);
    await verifyResult(result, verify, repositoryRoot);
    lock.assertOwned();
    // Verify the generated outputs again after providers/extensions have run.
    const drift = outputStateIssues(repositoryRoot, state);
    if (drift.length) {
      result.ok = false;
      result.status = "verification-failed";
      result.issues.push(...drift);
    }
    state.journal.status = result.status;
    saveChangeJournal(repositoryRoot, state);
    cleanupChangeStages(repositoryRoot, state, { completed: result.ok });
    if (result.ok) finishChangeJournal(repositoryRoot, state);
  } catch (error) {
    result.ok = false;
    result.status = state ? "recovery-required" : "rejected";
    result.issues.push(issue("application-failed", error.message));
  } finally {
    lock.release();
  }
  return result;
}

async function verifyResult(result, verify, root) {
  try {
    const analysis = await verify(root);
    result.ok = analysis.ok === true;
    result.status = result.ok ? "completed" : "verification-failed";
    result.verification = { status: result.ok ? "passed" : "failed", command: "check", diagnostics: analysis.diagnostics,
      errors: analysis.errors, summary: analysis.summary, providerSummary: analysis.providerSummary, execution: analysis.execution, coverage: analysis.coverage };
    if (!result.ok) result.issues.push(issue("verification-failed", "Repository check did not pass. Inspect its diagnostics and errors; the change remains incomplete. Fix and reapply to verify, or recover the plan."));
  } catch (error) {
    result.status = "verification-failed";
    result.verification = { status: "failed", command: "check", diagnostics: [], errors: [{ stage: "verification", message: error.message }] };
    result.issues.push(issue("verification-failed", error.message));
  }
  return result;
}

/** Explicitly recover an interrupted/failed change by rolling back its own writes. */
export function recoverRepositoryChangePlan({ root = process.cwd(), plan, dryRun = false } = {}) {
  if (typeof dryRun !== "boolean") throw new TypeError("dryRun must be a boolean.");
  const repositoryRoot = resolveRepositoryRoot(root);
  const result = { apiVersion: "repoatlas.plan-recovery/v1", ok: false, status: "rejected", root: repositoryRoot,
    planId: plan?.id, dryRun, issues: eligible(plan), verification: { status: "not-run" } };
  if (result.issues.length) return result;
  let lock;
  try {
    lock = acquireChangeExecutionLock(repositoryRoot, { dryRun });
    lock.assertOwned();
  } catch (error) {
    result.issues.push(issue(error.code ?? "change-in-progress", error.message));
    return result;
  }
  try {
    assertSafeWriteTargets(repositoryRoot, [configPath]);
    const journals = readChangeJournals(repositoryRoot, plan);
    result.journal = journals.active;
    if (!journals.pending) {
      // A completed plan is not an open transaction and cannot undo later development.
      if (journals.completed && plan.status === "requires-work") return requiresWorkResult(result, plan);
      return { ...result, ok: true, status: journals.completed ? "already-completed" : "no-pending-change" };
    }
    const state = journals.pending;
    assertJournal(repositoryRoot, plan, state);
    if (journals.completed) {
      assertJournal(repositoryRoot, plan, journals.completed);
      if (state.journal.status !== "completed" || journals.completed.source !== state.source) throw new Error("Active and completed journals conflict; preserve both for review.");
      if (!dryRun) finishChangeJournal(repositoryRoot, state);
      if (plan.status === "requires-work") return requiresWorkResult(result, plan);
      return { ...result, ok: true, status: "already-completed" };
    }
    if (state.journal.status === "completed") {
      result.issues = outputStateIssues(repositoryRoot, state);
      if (result.issues.length) return { ...result, status: "recovery-required" };
      cleanupChangeStages(repositoryRoot, state, { completed: true, dryRun });
      if (!dryRun) finishChangeJournal(repositoryRoot, state);
      if (plan.status === "requires-work") return requiresWorkResult(result, plan);
      return { ...result, ok: true, status: dryRun ? "dry-run" : "already-completed" };
    }
    result.issues = unchangedInheritedConfiguration(repositoryRoot, state);
    lock.assertOwned();
    if (!result.issues.length) result.issues = rollbackChangeJournal(repositoryRoot, state, { dryRun });
    result.ok = result.issues.length === 0;
    result.status = result.ok ? dryRun ? "dry-run" : "rolled-back" : "recovery-required";
  } catch (error) { result.issues.push(issue(error.code ?? "recovery-failed", error.message)); }
  finally { lock.release(); }
  return result;
}
