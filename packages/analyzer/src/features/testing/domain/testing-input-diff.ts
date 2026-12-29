import type { TestEvidenceFingerprint } from "#src/features/testing/domain/test-evidence.types.js";

type Snapshot = Pick<TestEvidenceFingerprint, "inputs"> & { value: string; execution?: unknown };

const metadataPaths = {
  revision: ["repository", "revision"], worktree: ["repository", "worktreeId"],
  environment: ["environment"], nodeOptions: ["nodeOptionsSha256"], node: ["node"],
  platform: ["platform"], arch: ["arch"], system: ["systemSha256"], suite: ["suite"],
} as const;

function fieldValues(execution: unknown, path: readonly string[]) {
  const entries: readonly unknown[] = Array.isArray(execution) ? execution : [execution];
  return entries.map((entry) => path.reduce<unknown>((object, key) =>
    object && typeof object === "object" && Object.hasOwn(object, key) ? (object as Record<string, unknown>)[key] : undefined, entry));
}

/** Describe fingerprint changes using input identifiers only. Never return environment values or digests. */
export function diffTestingInputs(before?: Snapshot | null, after?: Snapshot | null): {
  before: string; after: string; added: string[]; removed: string[]; modified: string[]; metadataChanged: boolean; metadataFields: string[];
} | null {
  if (!before || !after) return null;
  const changes = { before: before.value, after: after.value, added: [] as string[], removed: [] as string[], modified: [] as string[], metadataChanged: false, metadataFields: [] as string[] };
  if (before.value === after.value) return changes;

  const present = (fingerprint: Snapshot) => new Map((fingerprint.inputs ?? [])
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
  if (changes.metadataChanged) {
    for (const [name, path] of Object.entries(metadataPaths)) {
      if (JSON.stringify(fieldValues(before.execution, path)) !== JSON.stringify(fieldValues(after.execution, path))) changes.metadataFields.push(name);
    }
  }
  return changes;
}
