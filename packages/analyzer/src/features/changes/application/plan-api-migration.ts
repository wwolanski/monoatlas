import type { Comparison } from "#src/features/changes/application/change-comparison.types.js";
import type { PlanningServices, PathState } from "#src/features/changes/application/planning-services.types.js";
import type { ChangeWork } from "#src/features/changes/domain/change-plan.types.js";
const inside = (parent: string, target: string) => target.startsWith(`${parent}/`);
const sourceFile = /\.[cm]?[jt]sx?$/i;

/** An explicit assignment permits a mechanical move, never a semantic code split. */
export function planApiMigration(root: string, config: object, comparison: Comparison, work: ChangeWork, operations: PlanningServices): void {
  const { change, observation, moduleBoundaries, choices } = comparison;
  const blocker = (code: string, message: string, fields: object = {}) => work.blockers.push({ code, message, ...fields });
  const apiOperations = choices.effective.find((entry) => entry.id === "api-operations");
  if (apiOperations?.before?.value !== "flat" || apiOperations?.after?.value !== "read-write" ||
      choices.extensions.some((entry) => entry.before?.enabled !== entry.after?.enabled) ||
      choices.effective.some((entry) => entry.id !== "api-operations" &&
        (entry.before?.value !== entry.after?.value || entry.before?.active !== entry.after?.active))) {
    blocker("unsupported-api-migration", "Explicit moves currently support only flat to read-write with the other effective API choices unchanged. Prepare DTO or other semantic changes separately.");
    return;
  }
  const apiRoot = moduleBoundaries.before.filter((entry) => entry.kind === "directory")
    .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))[0]?.path;
  const destinations = moduleBoundaries.after.filter((entry) =>
    ["feature.api-operations.read-write.api-read", "feature.api-operations.read-write.api-write"].includes(entry.nodeId!));
  const entries = new Map<string, PathState>(observation.entries.map((entry) => [entry.path, entry]));
  function observe(relative: string) {
    let current = relative;
    while (current !== ".") {
      if (!entries.has(current)) entries.set(current, operations.observeChangePath(root, current));
      current = operations.path.dirname(current);
    }
    return entries.get(relative)!;
  }
  const moves = [...change.moves!].sort((a, b) => a.from.localeCompare(b.from));
  const targetFiles = new Set(moves.map((move) => move.to));
  for (const move of moves) {
    if (!apiRoot || !inside(apiRoot, move.from) || !sourceFile.test(move.from) ||
        !destinations.some((entry) => inside(entry.path, move.to)) || !sourceFile.test(move.to) ||
        operations.path.extname(move.from) !== operations.path.extname(move.to)) {
      blocker("invalid-move-scope", "Assign an existing API source file to the resolved read or write boundary, preserving its source extension and feature owner.", { path: move.from, to: move.to });
      continue;
    }
    const source = observe(move.from);
    const target = observe(move.to);
    if (source.kind !== "file") blocker("move-source-missing", "A move requires an existing regular source file. Preserve the current repository and correct the assignment.", { path: move.from });
    if (target.kind !== "missing") blocker("path-collision", "The move destination already exists. Preserve that file and choose a distinct destination before planning again.", { path: move.to });
    let parent = operations.path.dirname(move.to);
    while (inside(apiRoot, parent)) {
      if (targetFiles.has(parent)) blocker("path-collision", "A planned file is also a parent of another destination. Assign distinct file and directory paths before planning again.", { path: parent });
      const state = observe(parent);
      if (!["directory", "missing"].includes(state.kind)) blocker("path-collision", "A destination parent is not a directory. Resolve the conflict without overwriting its contents.", { path: parent });
      parent = operations.path.dirname(parent);
    }
  }
  observation.entries = [...entries.values()].sort((a, b) => a.path.localeCompare(b.path)) as typeof observation.entries;
  if (work.blockers.length) return;
  const references = operations.planMigrationReferences({ root, config, moves, observation });
  work.blockers.push(...references.blockers);
  for (const entry of references.entries) entries.set(entry.path, entry);
  observation.entries = [...entries.values()].sort((a, b) => a.path.localeCompare(b.path)) as typeof observation.entries;
  if (work.blockers.length) return;
  const updates = new Map(references.updates.map((entry) => [entry.path, entry]));
  for (const update of updates.values()) {
    if (update.importOrderChanged) observation.limitations.push({
      code: "import-initialization-order-review", path: update.path,
      message: "This plan restores alphabetical order within an existing import group after changing paths. Review module initialization effects: reordering value imports can change evaluation order.",
    });
  }
  for (const { from, to } of moves) {
    const contents = updates.get(from)?.contents ?? operations.readText(root, from);
    work.operations.push({ kind: "move-file", path: from, to, contents, contentFingerprint: operations.contentFingerprint(contents),
      sourceFingerprint: entries.get(from)!.fingerprint, automatic: true,
      reason: { code: "explicit-api-assignment", message: "Move this file to its explicitly assigned responsibility and preserve resolved dependencies." } });
    updates.delete(from);
    let parent = operations.path.dirname(to);
    while (inside(apiRoot, parent)) {
      if (entries.get(parent)!.kind === "missing" && !work.operations.some((op) => op.path === parent)) {
        work.operations.push({ kind: "create-directory", path: parent, automatic: true,
          reason: { code: "move-parent", message: "Parent directory for an explicitly assigned API file." } });
      }
      parent = operations.path.dirname(parent);
    }
  }
  for (const { importOrderChanged, ...update } of updates.values()) work.operations.push({ ...update, kind: "update-file", automatic: true,
    reason: { code: "resolved-reference-update", message: importOrderChanged
      ? "Update resolved module specifiers and preserve the existing alphabetical import convention; review the changed evaluation order before applying."
      : "Update only parsed module specifiers whose resolved destination changes in this migration." } });
  work.operations.sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
}
