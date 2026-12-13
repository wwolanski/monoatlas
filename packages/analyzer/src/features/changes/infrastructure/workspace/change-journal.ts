import fs from "node:fs";
import path from "node:path";

import { canonicalJson } from "#src/features/architecture/primitives.js";
import type { ExpandedOperation } from "#src/features/changes/domain/change-plan-operations.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.js";
import { contentFingerprint, observeChangePath } from "#src/features/changes/infrastructure/repository/change-observation.js";
import { assertSafeWriteTargets, writeFilesAtomically } from "#src/features/repository/observations.js";

type Identity = Pick<fs.Stats, "dev" | "ino">;
export interface JournalStep {
  path: string; kind: ExpandedOperation["kind"]; state: "pending" | "intent" | "done" | "reverted";
  before: string | null; after?: string | null; sourceFingerprint?: string; mode?: number;
  moveSource?: string; stage?: string; restoreStage?: string;
  identity?: Identity; beforeIdentity?: Identity; restoreIdentity?: Identity;
}
interface Journal {
  apiVersion: "monoatlas.change-journal/v1"; plan: ChangePlan; status: string;
  steps: JournalStep[]; fingerprint?: string;
}
export interface JournalState { journal: Journal; source: string }

const directory = ".monoatlas/changes";
const active = `${directory}/active.json`;
const identity = (stat: fs.Stats) => ({ dev: stat.dev, ino: stat.ino });
const sameIdentity = (stat: fs.Stats, expected?: Identity) => expected && stat.dev === expected.dev && stat.ino === expected.ino;
const serialize = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function journalPaths(plan: ChangePlan) {
  if (!/^sha256:[a-f0-9]{64}$/.test(plan?.id)) throw new Error("Invalid plan identifier. Recompute and review the plan.");
  return { active, receipt: `${directory}/${plan.id.slice(7)}.json` };
}

function readJournal(root: string, relative: string) {
  assertSafeWriteTargets(root, [relative], { allowMissingParents: true });
  if (observeChangePath(root, relative).kind === "missing") return null;
  const source = fs.readFileSync(path.join(root, relative), "utf8");
  const journal = JSON.parse(source) as Journal;
  const { fingerprint, ...body } = journal;
  if (journal.apiVersion !== "monoatlas.change-journal/v1" || fingerprint !== contentFingerprint(canonicalJson(body))) {
    throw new Error(`Invalid change journal ${relative}. Preserve it and restore its recorded version before recovery.`);
  }
  return { journal, source };
}

export function readChangeJournals(root: string, plan: ChangePlan): { pending: { journal: Journal; source: string; } | null; completed: { journal: Journal; source: string; } | null; active: string; receipt: string; } {
  const paths = journalPaths(plan);
  return { ...paths, pending: readJournal(root, paths.active), completed: readJournal(root, paths.receipt) };
}

function encoded(journal: Journal) {
  const body = { ...journal };
  delete body.fingerprint;
  return serialize({ ...body, fingerprint: contentFingerprint(canonicalJson(body)) });
}

export function saveChangeJournal(root: string, state: JournalState): void {
  const contents = encoded(state.journal);
  writeFilesAtomically(root, [{ path: active, contents, expected: state.source }]);
  state.source = contents;
}

export function startChangeJournal(root: string, plan: ChangePlan, steps: JournalStep[]): { journal: Journal; source: string; } {
  const paths = journalPaths(plan);
  assertSafeWriteTargets(root, [paths.active, paths.receipt], { allowMissingParents: true });
  if (observeChangePath(root, directory).kind === "missing") fs.mkdirSync(path.join(root, directory));
  const journal: Journal = { apiVersion: "monoatlas.change-journal/v1", plan, status: "writing", steps };
  const state = { journal, source: encoded(journal) };
  // Exclusive publication serializes mutations, including the asynchronous verification.
  writeFilesAtomically(root, [{ path: active, contents: state.source, expected: null }]);
  return state;
}

export function finishChangeJournal(root: string, state: JournalState): void {
  const { receipt } = journalPaths(state.journal.plan);
  const previous = readJournal(root, receipt);
  if (previous && previous.source !== state.source) throw new Error("Completed receipt differs from the active journal. Preserve both for review.");
  if (!previous) writeFilesAtomically(root, [{ path: receipt, contents: state.source, expected: null }]);
  removeActiveJournal(root, state);
}

function removeActiveJournal(root: string, state: JournalState) {
  assertSafeWriteTargets(root, [active]);
  if (fs.readFileSync(path.join(root, active), "utf8") !== state.source) throw new Error("Change journal was edited; preserve it for recovery.");
  fs.unlinkSync(path.join(root, active));
}

function stagePath(plan: ChangePlan, index: number) {
  return `${directory}/${plan.id.slice(7)}-${index}.stage`;
}

function removeStage(root: string, step: JournalStep, { dryRun = false } = {}) {
  if (!step.stage) return;
  assertSafeWriteTargets(root, [step.stage]);
  if (observeChangePath(root, step.stage).kind === "missing") return;
  const target = path.join(root, step.stage);
  const stat = fs.lstatSync(target);
  if (!sameIdentity(stat, step.identity) || fs.readFileSync(target, "utf8") !== step.after ||
      (step.mode !== undefined && (stat.mode & 0o7777) !== step.mode)) {
    throw new Error(`Staged file changed: ${step.stage}. Preserve it for review.`);
  }
  if (!dryRun) fs.unlinkSync(target);
}

function inspectOriginalFile(root: string, relative: string, step: Pick<JournalStep, "beforeIdentity" | "sourceFingerprint" | "mode">) {
  assertSafeWriteTargets(root, [relative]);
  const absolute = path.join(root, relative);
  const stat = fs.lstatSync(absolute);
  const bytes = fs.readFileSync(absolute);
  if (!stat.isFile() || !sameIdentity(stat, step.beforeIdentity) ||
      contentFingerprint(bytes) !== step.sourceFingerprint || (stat.mode & 0o7777) !== step.mode) {
    throw new Error(`Original file changed: ${relative}. Preserve it and reconcile recovery.`);
  }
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

function removeOriginalBackup(root: string, step: JournalStep, { dryRun = false } = {}) {
  if (!step.stage) return;
  if (observeChangePath(root, step.path).kind !== "missing") {
    throw new Error(`Original path reappeared before finalization: ${step.path}. Preserve both versions for review.`);
  }
  assertSafeWriteTargets(root, [step.stage]);
  if (observeChangePath(root, step.stage).kind === "missing") return;
  inspectOriginalFile(root, step.stage, step);
  if (!dryRun) fs.unlinkSync(path.join(root, step.stage));
}

function restoreRemovedFile(root: string, state: JournalState, step: JournalStep, { dryRun = false } = {}) {
  step.stage ??= stagePath(state.journal.plan, state.journal.steps.indexOf(step));
  if (!step.beforeIdentity || !step.sourceFingerprint) throw new Error("Removed file recovery is missing its recorded source identity.");
  const sourceKind = observeChangePath(root, step.path).kind;
  const stageKind = observeChangePath(root, step.stage).kind;
  if (sourceKind !== "missing" && sourceKind !== "file") throw new Error(`Original path is blocked during recovery: ${step.path}. Preserve it for review.`);
  if (stageKind !== "missing" && stageKind !== "file") throw new Error(`Recovery stage is blocked: ${step.stage}. Preserve it for review.`);

  if (sourceKind === "file") {
    inspectOriginalFile(root, step.path, step);
    if (stageKind === "file") {
      inspectOriginalFile(root, step.stage, step);
      const source = fs.lstatSync(path.join(root, step.path));
      const stage = fs.lstatSync(path.join(root, step.stage));
      if (!sameIdentity(source, { dev: stage.dev, ino: stage.ino })) {
        throw new Error(`Original path and recovery stage both exist with different identities: ${step.path}. Preserve both for review.`);
      }
      if (!dryRun) fs.unlinkSync(path.join(root, step.stage));
    }
  } else {
    if (stageKind !== "file") throw new Error(`Original file and recovery stage are both missing: ${step.path}. Restore the recorded source explicitly.`);
    inspectOriginalFile(root, step.stage, step);
    if (!dryRun) {
      assertSafeWriteTargets(root, [step.path]);
      if (observeChangePath(root, step.path).kind !== "missing") throw new Error(`Original path reappeared during recovery: ${step.path}. Preserve it for review.`);
      fs.linkSync(path.join(root, step.stage), path.join(root, step.path));
      inspectOriginalFile(root, step.path, step);
      fs.unlinkSync(path.join(root, step.stage));
    }
  }
  if (!dryRun) {
    step.state = "reverted";
    saveChangeJournal(root, state);
  }
}

function inspectRestoreStage(root: string, step: JournalStep) {
  if (!step.restoreStage) return;
  assertSafeWriteTargets(root, [step.restoreStage]);
  if (observeChangePath(root, step.restoreStage).kind === "missing") return;
  const target = path.join(root, step.restoreStage);
  const stat = fs.lstatSync(target);
  if (!sameIdentity(stat, step.restoreIdentity) || fs.readFileSync(target, "utf8") !== step.before ||
      (step.mode !== undefined && (stat.mode & 0o7777) !== step.mode)) {
    throw new Error(`Configuration recovery stage changed: ${step.restoreStage}. Preserve it for review.`);
  }
}

function restoreOriginalFile(root: string, state: JournalState, step: JournalStep) {
  if (step.before === null || step.mode === undefined) throw new Error("Missing file recovery baseline.");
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
  const stat = fs.lstatSync(target);
  if (!sameIdentity(stat, step.identity) || fs.readFileSync(target, "utf8") !== step.after ||
      (step.mode !== undefined && (stat.mode & 0o7777) !== step.mode)) throw new Error("File changed during recovery; preserve the later edit.");
  fs.renameSync(path.join(root, step.restoreStage), target);
}

export function commitChangeStep(root: string, state: JournalState, index: number): void {
  const step = state.journal.steps[index];
  assertFastifyRouteInputs(root, state.journal.plan);
  if (step.kind === "remove-file") {
    assertSafeWriteTargets(root, [step.path, stagePath(state.journal.plan, index)]);
    const target = path.join(root, step.path);
    const stage = stagePath(state.journal.plan, index);
    if (observeChangePath(root, step.path).kind !== "file") throw new Error(`Source changed before removal: ${step.path}. Preserve it and recompute the plan.`);
    inspectOriginalFile(root, step.path, step);
    if (observeChangePath(root, stage).kind !== "missing") throw new Error(`Recovery stage already exists: ${stage}. Preserve it for review.`);
    step.stage = stage;
    step.identity = step.beforeIdentity;
    step.state = "intent";
    saveChangeJournal(root, state);
    assertSafeWriteTargets(root, [step.path, step.stage]);
    inspectOriginalFile(root, step.path, step);
    // hard-link creation is exclusive: a pre-existing stage is never replaced.
    // The journal records ownership first, so either side of the following
    // unlink can be reconciled after process interruption.
    fs.linkSync(target, path.join(root, step.stage));
    inspectOriginalFile(root, step.stage, step);
    fs.unlinkSync(target);
    step.state = "done";
    saveChangeJournal(root, state);
    return;
  }
  const target = path.join(root, step.path);
  assertSafeWriteTargets(root, [step.kind === "create-directory" ? `${step.path}/.monoatlas-probe` : step.path], { allowMissingParents: true });
  const current = observeChangePath(root, step.path);
  if (step.moveSource) inspectOriginalFile(root, step.moveSource, { beforeIdentity: step.beforeIdentity, sourceFingerprint: step.sourceFingerprint, mode: step.mode });
  if (step.before === null ? current.kind !== "missing" : current.kind !== "file" ||
      !sameIdentity(fs.lstatSync(target), step.beforeIdentity) || fs.readFileSync(target, "utf8") !== step.before) {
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
      if (typeof step.after !== "string") throw new Error("Missing file contents in change journal.");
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

export function cleanupChangeStages(root: string, state: JournalState, { completed = false, dryRun = false } = {}): void {
  for (const step of state.journal.steps) {
    if (step.kind === "remove-file") {
      if (completed) removeOriginalBackup(root, step, { dryRun });
    }
    else removeStage(root, step, { dryRun });
  }
}

/** Undo only recorded inodes with the expected bytes; never recursively delete a feature. */
export function rollbackChangeJournal(root: string, state: JournalState, { dryRun = false } = {}): { code: string; path: string; message: string }[] {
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
      if (step.kind === "remove-file") {
        restoreRemovedFile(root, state, step, { dryRun });
        continue;
      }
      inspectRestoreStage(root, step);
      if (["update-config", "update-file"].includes(step.kind) && step.state === "pending") {
        const original = path.join(root, step.path);
        const stat = observeChangePath(root, step.path).kind === "file" ? fs.lstatSync(original) : null;
        if (!stat || !sameIdentity(stat, step.beforeIdentity) || fs.readFileSync(original, "utf8") !== step.before ||
            (step.mode !== undefined && (stat.mode & 0o7777) !== step.mode)) {
          throw new Error(`${step.kind === "update-config" ? "Configuration" : "Importer file"} changed before its planned update; preserve the later edit before reconciling recovery.`);
        }
      }
      if (step.state !== "pending" && step.state !== "reverted") {
        const actual = observeChangePath(root, step.path);
        if (actual.kind !== "missing") {
          const target = path.join(root, step.path);
          const unchangedOriginal = step.before !== null && actual.kind === "file" &&
            (sameIdentity(fs.lstatSync(target), step.beforeIdentity) || sameIdentity(fs.lstatSync(target), step.restoreIdentity)) &&
            fs.readFileSync(target, "utf8") === step.before &&
            (step.mode === undefined || (fs.lstatSync(target).mode & 0o7777) === step.mode);
          if (unchangedOriginal) {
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
            const stat = fs.lstatSync(target);
            if (actual.kind !== "file" || fs.readFileSync(target, "utf8") !== step.after ||
                (step.mode !== undefined && (stat.mode & 0o7777) !== step.mode)) throw new Error("File has later edits; preserve it and reconcile the change explicitly.");
            if (!dryRun) {
              if (step.before === null) fs.unlinkSync(target);
              else restoreOriginalFile(root, state, step);
            }
          }
        } else if (step.before !== null) throw new Error("The updated file is missing; restore it explicitly before recovery.");
      }
      removeStage(root, step, { dryRun });
      if (!dryRun) {
        step.state = "reverted";
        saveChangeJournal(root, state);
      }
    } catch (error) {
      issues.push({ code: "recovery-conflict", path: step.path, message: (error instanceof Error ? error.message : String(error)) });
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
