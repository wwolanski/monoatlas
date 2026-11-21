/** Describe fingerprint changes using input identifiers only. */
export function diffTestingInputs(before, after) {
  if (!before || !after) return null;
  const changes = { before: before.value, after: after.value, added: [], removed: [], modified: [], metadataChanged: false };
  if (before.value === after.value) return changes;

  const present = (fingerprint) => new Map((fingerprint.inputs ?? [])
    .filter((input) => input.sha256 !== null && input.status !== "missing")
    .map((input) => [input.path, input]));
  const previous = present(before);
  const current = present(after);
  for (const [filename, input] of current) {
    if (!previous.has(filename)) changes.added.push(filename);
    else if (JSON.stringify(previous.get(filename)) !== JSON.stringify(input)) changes.modified.push(filename);
  }
  for (const filename of previous.keys()) {
    if (!current.has(filename)) changes.removed.push(filename);
  }
  changes.added.sort();
  changes.removed.sort();
  changes.modified.sort();
  changes.metadataChanged = JSON.stringify(before.execution) !== JSON.stringify(after.execution);
  return changes;
}
