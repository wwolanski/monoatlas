import type { Example, SeedNode, SourceEntry } from "#src/features/seed/infrastructure/generation/generation-model.js";
const STARTER_REASON = Object.freeze({
  code: "runtime-starter",
  message: "Optional neutral starter source for the selected architecture.",
});

export function starterSourceMetadata(): Pick<SourceEntry, "contentKind" | "required" | "presence" | "reason"> {
  return {
    contentKind: "starter",
    required: false,
    presence: "optional",
    reason: STARTER_REASON,
  } as const;
}

export function exampleSourceMetadata(
  example: Example, owner: string = example.owner,
): Pick<SourceEntry, "contentKind" | "required" | "presence" | "reason" | "exampleSet" | "provenance"> {
  return {
    contentKind: "example",
    required: false,
    presence: "optional",
    exampleSet: example.id,
    reason: { code: "selected-example", message: `Explicitly selected the "${example.id}" example set for ${owner}.` },
    provenance: [{ kind: "example", id: example.id, owner, scope: "feature", source: "catalog" }],
  } as const;
}

export function exampleFilename(filename: string): string {
  const slash = filename.lastIndexOf("/");
  const directory = slash === -1 ? "" : filename.slice(0, slash + 1);
  const basename = filename.slice(slash + 1);
  if (/^_.+\.example\.[^.]+$/.test(basename)) return filename;
  const extension = basename.match(/\.[^.]+$/)?.[0];
  if (!extension) throw new TypeError(`Example source filename needs an extension: ${filename}`);
  const artifact = basename.slice(0, -extension.length);
  return `${directory}_${artifact}.example${extension}`;
}

export function exampleNodeId(nodeId: string, exampleId: string, artifact: string): string {
  return `${nodeId}.example-${exampleId}-${artifact.replaceAll(/[^a-zA-Z0-9-]/g, "-")}`;
}

export function exampleFilePath(node: SeedNode, filename: string): string {
  if (!filename) return exampleFilename(node.path);
  const directory = node.kind === "file" ? node.path.slice(0, node.path.lastIndexOf("/")) : node.path;
  return `${directory}/${exampleFilename(filename)}`;
}
