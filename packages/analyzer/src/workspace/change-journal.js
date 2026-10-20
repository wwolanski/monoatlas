import fs from "node:fs";
import path from "node:path";
import { canonicalJson } from "#src/architecture/canonical-json.js";
import { contentFingerprint, observeChangePath } from "#src/repository/change-observation.js";
import { assertSafeWriteTargets, writeFilesAtomically } from "#src/workspace/safe-write.js";

const directory = ".repoatlas/changes";
const active = `${directory}/active.json`;
const identity = (stat) => ({ dev: stat.dev, ino: stat.ino });
const sameIdentity = (stat, expected) => expected && stat.dev === expected.dev && stat.ino === expected.ino;
const serialize = (value) => `${JSON.stringify(value, null, 2)}\n`;

function journalPaths(plan) {
  if (!/^sha256:[a-f0-9]{64}$/.test(plan?.id)) throw new Error("Invalid plan identifier. Recompute and review the plan.");
  return { active, receipt: `${directory}/${plan.id.slice(7)}.json` };
}

function readJournal(root, relative) {
  assertSafeWriteTargets(root, [relative], { allowMissingParents: true });
  if (observeChangePath(root, relative).kind === "missing") return null;
  const source = fs.readFileSync(path.join(root, relative), "utf8");
  const journal = JSON.parse(source);
  const { fingerprint, ...body } = journal;
  if (journal.apiVersion !== "repoatlas.change-journal/v1" || fingerprint !== contentFingerprint(canonicalJson(body))) {
    throw new Error(`Invalid change journal ${relative}. Preserve it and restore its recorded version before recovery.`);
  }
  return { journal, source };
}

export function readChangeJournals(root, plan) {
  const paths = journalPaths(plan);
  return { ...paths, pending: readJournal(root, paths.active), completed: readJournal(root, paths.receipt) };
}

function encoded(journal) {
  const body = { ...journal };
  delete body.fingerprint;
  return serialize({ ...body, fingerprint: contentFingerprint(canonicalJson(body)) });
}

export function saveChangeJournal(root, state) {
  const contents = encoded(state.journal);
  writeFilesAtomically(root, [{ path: active, contents, expected: state.source }]);
  state.source = contents;
}

export function startChangeJournal(root, plan, steps) {
  const paths = journalPaths(plan);
  assertSafeWriteTargets(root, [paths.active, paths.receipt], { allowMissingParents: true });
  if (observeChangePath(root, directory).kind === "missing") fs.mkdirSync(path.join(root, directory));
  const state = { journal: { apiVersion: "repoatlas.change-journal/v1", plan, status: "writing", steps }, source: null };
  // Exclusive publication serializes mutations, including the asynchronous verification.
  writeFilesAtomically(root, [{ path: active, contents: encoded(state.journal), expected: null }]);
  state.source = encoded(state.journal);
  return state;
}

export function finishChangeJournal(root, state) {
  const { receipt } = journalPaths(state.journal.plan);
  const previous = readJournal(root, receipt);
  if (previous && previous.source !== state.source) throw new Error("Completed receipt differs from the active journal. Preserve both for review.");
  if (!previous) writeFilesAtomically(root, [{ path: receipt, contents: state.source, expected: null }]);
  removeActiveJournal(root, state);
}

function removeActiveJournal(root, state) {
  assertSafeWriteTargets(root, [active]);
  if (fs.readFileSync(path.join(root, active), "utf8") !== state.source) throw new Error("Change journal was edited; preserve it for recovery.");
  fs.unlinkSync(path.join(root, active));
}

function stagePath(plan, index) {
  return `${directory}/${plan.id.slice(7)}-${index}.stage`;
}

function removeStage(root, step, { dryRun = false } = {}) {
  if (!step.stage) return;
  assertSafeWriteTargets(root, [step.stage]);
  if (observeChangePath(root, step.stage).kind === "missing") return;
  const target = path.join(root, step.stage);
  if (!sameIdentity(fs.lstatSync(target), step.identity) || fs.readFileSync(target, "utf8") !== step.after) {
    throw new Error(`Staged file changed: ${step.stage}. Preserve it for review.`);
  }
  if (!dryRun) fs.unlinkSync(target);
}

function inspectRestoreStage(root, step) {
  if (!step.restoreStage) return;
  assertSafeWriteTargets(root, [step.restoreStage]);
  if (observeChangePath(root, step.restoreStage).kind === "missing") return;
  const target = path.join(root, step.restoreStage);
  if (!sameIdentity(fs.lstatSync(target), step.restoreIdentity) || fs.readFileSync(target, "utf8") !== step.before) {
    throw new Error(`Configuration recovery stage changed: ${step.restoreStage}. Preserve it for review.`);
  }
}

function restoreConfiguration(root, state, step) {
  step.restoreStage ??= `${step.stage}.restore`;
  saveChangeJournal(root, state);
  assertSafeWriteTargets(root, [step.restoreStage]);
  if (observeChangePath(root, step.restoreStage).kind === "missing") {
    const descriptor = fs.openSync(path.join(root, step.restoreStage), "wx", step.mode);
    try {
      step.restoreIdentity = identity(fs.fstatSync(descriptor));
      fs.writeFileSync(descriptor, step.before);
      fs.fchmodSync(descriptor, step.mode);
      fs.fsyncSync(descriptor);
    } finally { fs.closeSync(descriptor); }
    saveChangeJournal(root, state);
  }
  inspectRestoreStage(root, step);
  assertSafeWriteTargets(root, [step.path]);
  const target = path.join(root, step.path);
  if (!sameIdentity(fs.lstatSync(target), step.identity) || fs.readFileSync(target, "utf8") !== step.after) throw new Error("Configuration changed during recovery; preserve the later edit.");
  fs.renameSync(path.join(root, step.restoreStage), target);
}

export function commitChangeStep(root, state, index) {
  const step = state.journal.steps[index];
  const target = path.join(root, step.path);
  assertSafeWriteTargets(root, [step.kind === "create-directory" ? `${step.path}/.repoatlas-probe` : step.path], { allowMissingParents: true });
  const current = observeChangePath(root, step.path);
  if (step.before === null ? current.kind !== "missing" : current.kind !== "file" || fs.readFileSync(target, "utf8") !== step.before) {
    throw new Error(`Target changed before writing: ${step.path}. Preserve it and recompute the plan.`);
  }
  if (step.kind === "create-directory") {
    step.state = "intent";
    saveChangeJournal(root, state);
    fs.mkdirSync(target);
    step.identity = identity(fs.lstatSync(target));
  } else {
    step.stage = stagePath(state.journal.plan, index);
    assertSafeWriteTargets(root, [step.stage]);
    // Record the stage name before creating it. An interrupted, unrecorded inode
    // remains an explicit recovery conflict, never an assumed owned file.
    saveChangeJournal(root, state);
    const descriptor = fs.openSync(path.join(root, step.stage), "wx", step.mode ?? 0o666);
    try {
      step.identity = identity(fs.fstatSync(descriptor));
      fs.writeFileSync(descriptor, step.after);
      if (step.mode !== undefined) fs.fchmodSync(descriptor, step.mode);
      fs.fsyncSync(descriptor);
    } finally { fs.closeSync(descriptor); }
    step.state = "intent";
    saveChangeJournal(root, state);
    assertSafeWriteTargets(root, [step.path]);
    if (step.before === null) fs.linkSync(path.join(root, step.stage), target);
    else {
      if (fs.readFileSync(target, "utf8") !== step.before) throw new Error(`Configuration changed before commit: ${step.path}`);
      fs.renameSync(path.join(root, step.stage), target);
    }
  }
  step.state = "done";
  saveChangeJournal(root, state);
}

export function cleanupChangeStages(root, state) {
  for (const step of state.journal.steps) removeStage(root, step);
}

/** Undo only recorded inodes with the expected bytes; never recursively delete a feature. */
export function rollbackChangeJournal(root, state, { dryRun = false } = {}) {
  const issues = [];
  if (!dryRun) {
    const conflicts = rollbackChangeJournal(root, state, { dryRun: true });
    if (conflicts.length) {
      state.journal.status = "recovery-required";
      saveChangeJournal(root, state);
      return conflicts;
    }
  }
  if (!dryRun) { state.journal.status = "rolling-back"; saveChangeJournal(root, state); }
  for (const step of [...state.journal.steps].reverse()) {
    try {
      inspectRestoreStage(root, step);
      if (step.kind === "update-config" && step.state === "pending") {
        const original = path.join(root, step.path);
        if (observeChangePath(root, step.path).kind !== "file" || !sameIdentity(fs.lstatSync(original), step.beforeIdentity) || fs.readFileSync(original, "utf8") !== step.before) {
          throw new Error("Configuration changed before its planned update; preserve the later choices before reconciling recovery.");
        }
      }
      if (step.state !== "pending" && step.state !== "reverted") {
        const actual = observeChangePath(root, step.path);
        if (actual.kind !== "missing") {
          const target = path.join(root, step.path);
          const unchangedConfig = step.before !== null && actual.kind === "file" &&
            (sameIdentity(fs.lstatSync(target), step.beforeIdentity) || sameIdentity(fs.lstatSync(target), step.restoreIdentity)) &&
            fs.readFileSync(target, "utf8") === step.before;
          if (unchangedConfig) {
            // A failed publication may leave the original config in place.
            removeStage(root, step, { dryRun });
            if (!dryRun) { step.state = "reverted"; saveChangeJournal(root, state); }
            continue;
          }
          if (!sameIdentity(fs.lstatSync(target), step.identity)) throw new Error("Path identity changed or its creation was interrupted before ownership was recorded.");
          if (step.kind === "create-directory") {
            if (dryRun) {
              const owned = new Set(state.journal.steps.filter((item) => item.state !== "pending" && item.state !== "reverted").map((item) => item.path));
              if (fs.readdirSync(target).some((name) => !owned.has(`${step.path}/${name}`))) throw new Error("Directory contains later files; preserve them before reconciling recovery.");
            } else fs.rmdirSync(target);
          } else {
            if (actual.kind !== "file" || fs.readFileSync(target, "utf8") !== step.after) throw new Error("File has later edits; preserve it and reconcile the change explicitly.");
            if (!dryRun) {
              if (step.before === null) fs.unlinkSync(target);
              else restoreConfiguration(root, state, step);
            }
          }
        } else if (step.before !== null) throw new Error("The updated configuration is missing; restore it explicitly before recovery.");
      }
      removeStage(root, step, { dryRun });
      if (!dryRun) {
        step.state = "reverted";
        saveChangeJournal(root, state);
      }
    } catch (error) {
      issues.push({ code: "recovery-conflict", path: step.path, message: error.message });
      if (!dryRun) break;
    }
  }
  if (!dryRun) {
    state.journal.status = issues.length ? "recovery-required" : "rolled-back";
    saveChangeJournal(root, state);
    if (!issues.length) removeActiveJournal(root, state);
  }
  return issues;
}
