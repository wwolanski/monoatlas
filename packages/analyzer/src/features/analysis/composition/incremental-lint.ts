import path from "node:path";

import type { Lint, PreviousLint } from "#src/features/analysis/composition/incremental-lint.types.js";

/** Include every transitive importer, regardless of graph or input ordering. */
export function includeDependentFiles(changed: Set<string>, outgoing: ReadonlyMap<string, readonly string[]>): void {
  const importers = new Map<string, string[]>();
  for (const [file, targets] of outgoing) for (const target of targets) {
    const sources = importers.get(target) ?? [];
    sources.push(file);
    importers.set(target, sources);
  }
  for (const file of changed) for (const importer of importers.get(file) ?? []) changed.add(importer);
}

/** A provider and consumer can be sibling importers of one state context. */
export function includeContextPeers(changed: Set<string>, outgoing: ReadonlyMap<string, readonly string[]>, isContext: (file: string) => boolean): void {
  includeDependentFiles(changed, outgoing);
  const contexts = new Set<string>();
  const checked = new Map<string, boolean>();
  for (const file of changed) for (const target of outgoing.get(file) ?? []) {
    if (!checked.has(target)) checked.set(target, isContext(target));
    if (checked.get(target)) contexts.add(target);
  }
  if (!contexts.size) return;
  for (const [file, targets] of outgoing) if (targets.some((target) => contexts.has(target))) changed.add(file);
  includeDependentFiles(changed, outgoing);
}

// Preserve grouped evidence only when the new pass attests to exactly the
// same rules and scopes on the affected subset. A routing change needs a full pass.
function evidence(lint: Lint, selected: Set<string>) {
  return lint.execution.flatMap((record) => {
    const paths = record.scope.paths.filter((file) => selected.has(file)).sort();
    return paths.length ? [JSON.stringify({ ...record, scope: { ...record.scope, paths } })] : [];
  }).sort();
}

export async function lintChangedFiles(root: string, files: string[], key: string, previous: PreviousLint | undefined,
  run: (files: string[]) => Promise<Lint>): Promise<Lint> {
  const stored = previous?.groups.get(key);
  if (!stored || !previous || stored.errors.length || stored.paths.length !== files.length ||
      stored.execution.some((record) => !record.scope.paths.length) ||
      stored.diagnostics.some((issue) => !issue.location?.file)) return run(files);
  const relative = (file: string) => path.relative(root, file).split(path.sep).join("/");
  const positions = new Map(stored.paths.map((file, index) => [relative(file), index]));
  if (!files.every((file) => positions.has(relative(file)))) return run(files);
  const affected = files.filter((file) => previous.changed.has(relative(file)));
  if (!affected.length) return stored;
  const current = await run(affected);
  if (affected.length === files.length) return current;
  const selected = new Set(affected.map(relative));
  if (current.errors.length || new Set(current.paths).size !== affected.length ||
      !current.paths.every((file) => selected.has(relative(file))) ||
      current.diagnostics.some((issue) => !issue.location?.file || !selected.has(issue.location.file)) ||
      current.execution.some((record) => !record.scope.paths.length || record.scope.paths.some((file) => !selected.has(file))) ||
      JSON.stringify(evidence(stored, selected)) !== JSON.stringify(evidence(current, selected))) return run(files);
  const diagnostics = [...stored.diagnostics.filter((issue) => !selected.has(issue.location!.file!)), ...current.diagnostics];
  diagnostics.sort((a, b) => positions.get(a.location!.file!)! - positions.get(b.location!.file!)!);
  return { ...stored, diagnostics };
}
